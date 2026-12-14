/**
 * Afastamentos (NOB-139, MED-23). Regras puras:
 * - validação do registro administrativo;
 * - conflito de períodos;
 * - avaliação derivada na leitura.
 * A avaliação cobre o exame de retorno (NR-7 7.5.9, sempre sugestão para o médico) e a sinalização
 * informativa de possível encaminhamento à Previdência (NR-7 7.5.19.5 c), só no contexto de
 * doença ou acidente relacionado ao trabalho e sem decidir nexo, incapacidade ou CAT.
 */
import { z } from "zod";

import { todayInSaoPaulo } from "@/shared/dates";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { addDays, daysBetween, suggestReturnToWorkExam } from "./nr7-schedule-rules";

export const ABSENCE_CAUSES = ["illness", "accident", "other"] as const;
export type AbsenceCause = (typeof ABSENCE_CAUSES)[number];
export const WORK_RELATIONS = [
  "occupational",
  "non_occupational",
  "not_determined",
] as const;
export type WorkRelation = (typeof WORK_RELATIONS)[number];

export const ABSENCE_CAUSE_LABELS: Record<AbsenceCause, string> = {
  illness: "Doença",
  accident: "Acidente",
  other: "Outro motivo",
};
export const WORK_RELATION_LABELS: Record<WorkRelation, string> = {
  occupational: "Relacionado ao trabalho (informado)",
  non_occupational: "Não relacionado ao trabalho (informado)",
  not_determined: "Relação com o trabalho não determinada",
};

/** Limites normativos (dias corridos, contando o primeiro e o último dia). */
export const RETURN_EXAM_MIN_DAYS = 30; // NR-7 7.5.9
export const SOCIAL_SECURITY_REFERRAL_DAYS = 15; // NR-7 7.5.19.5 c: "superior a 15 dias"

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = (message: string) =>
  z
    .string({ error: message })
    .regex(ISO, message)
    .refine(
      (v) =>
        !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
        new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v,
      message,
    );
const optionalIsoDate = (message: string) =>
  z.preprocess(
    (v) => (v === "" || v === null ? undefined : v),
    isoDate(message).optional(),
  );

export const absenceInputSchema = z
  .object({
    employeeId: requiredUuid("Funcionário é obrigatório."),
    cause: z.enum(ABSENCE_CAUSES, { error: "Informe a causa do afastamento." }),
    workRelation: z
      .enum(WORK_RELATIONS, { error: "Relação com o trabalho inválida." })
      .optional()
      .default("not_determined"),
    startsOn: isoDate("Data de início inválida."),
    endsOn: optionalIsoDate("Data de fim inválida."),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.endsOn && v.endsOn < v.startsOn)
      ctx.addIssue({
        code: "custom",
        path: ["endsOn"],
        message: "O último dia de afastamento não pode ser anterior ao início.",
      });
    if (v.cause === "other" && v.workRelation !== "not_determined")
      ctx.addIssue({
        code: "custom",
        path: ["workRelation"],
        message: "Para outro motivo, a relação com o trabalho não se aplica.",
      });
  });
export type AbsenceValues = z.output<typeof absenceInputSchema>;

export const absenceEndSchema = z
  .object({ endsOn: z.union([isoDate("Data de fim inválida."), z.null()]) })
  .strict();

export const absenceReturnSchema = z
  .object({ returnedOn: isoDate("Data de retorno inválida.") })
  .strict()
  .refine((v) => v.returnedOn <= todayInSaoPaulo(), {
    path: ["returnedOn"],
    message: "O retorno confirmado não pode ser no futuro.",
  });

/**
 * Correção da data do retorno confirmado (NOB-139): data digitada errada. Motivo obrigatório; o
 * histórico guarda o valor anterior e o novo. Só sem exame de retorno vinculado.
 */
export const absenceReturnCorrectionSchema = z
  .object({
    returnedOn: isoDate("Data de retorno inválida."),
    reason: z
      .string({ error: "Descreva o motivo da correção." })
      .trim()
      .min(10, "Descreva o motivo (mínimo de 10 caracteres).")
      .max(1000, "Máximo de 1000 caracteres."),
  })
  .strict()
  .refine((v) => v.returnedOn <= todayInSaoPaulo(), {
    path: ["returnedOn"],
    message: "O retorno confirmado não pode ser no futuro.",
  });

export const RETURN_CORRECTION_LINKED_MESSAGE =
  "Desfaça o vínculo do exame de retorno antes de corrigir a data do retorno.";

export const absenceCancelSchema = z
  .object({
    reason: z
      .string({ error: "Descreva o motivo do cancelamento." })
      .trim()
      .min(10, "Descreva o motivo (mínimo de 10 caracteres).")
      .max(1000, "Máximo de 1000 caracteres."),
  })
  .strict();

/** Último dia efetivo do período: véspera do retorno confirmado, fim informado ou em aberto. */
export function lastDayOf(a: { endsOn: string | null; returnedOn: string | null }) {
  if (a.returnedOn) return addDays(a.returnedOn, -1);
  return a.endsOn;
}

/** Dois períodos se cruzam? Fim desconhecido = em aberto (vai até o infinito). */
export function periodsOverlap(
  a: { startsOn: string; endsOn: string | null; returnedOn: string | null },
  b: { startsOn: string; endsOn: string | null; returnedOn: string | null },
): boolean {
  const aEnd = lastDayOf(a) ?? "9999-12-31";
  const bEnd = lastDayOf(b) ?? "9999-12-31";
  return a.startsOn <= bEnd && b.startsOn <= aEnd;
}

export type ReturnExamState =
  | "not_applicable" // outro motivo: a regra de doença/acidente não se aplica
  | "not_required" // < 30 dias com período conhecido
  | "monitor" // em andamento, sem data de fim, ainda abaixo de 30 dias
  | "required"; // ≥ 30 dias (conhecido ou já transcorrido)

export type AbsenceAssessment = {
  status: "ongoing" | "returned" | "cancelled";
  /** Dias já transcorridos até hoje (ou até o último dia conhecido, se anterior). */
  elapsedDays: number;
  /** Duração total, só quando o último dia é conhecido. */
  knownDays: number | null;
  returnExam: {
    state: ReturnExamState;
    reason: string;
    mustBeDoneBefore: string | null;
    /** Exame de retorno efetivamente registrado no cadastro de exames, se houver. */
    recordedOn: string | null;
    requiresMedicalConfirmation: true;
    reference: "NR-7 7.5.9";
  };
  /** Sinalização informativa (não decide nexo, incapacidade nem CAT). */
  socialSecurityReferral: { flagged: boolean; reason: string } | null;
  /**
   * NOB-110 (F6a, D6.2): cadeia de afastamentos contíguos da mesma causa que termina neste. A regra
   * dos 30 dias e a sinalização dos 15 dias contam desde o início da cadeia. `null` = sozinho.
   */
  chain: { startsOn: string; absences: number; days: number } | null;
};

/**
 * Avaliação derivada do afastamento. O retorno só é "realizado" com a data confirmada; o exame só
 * conta como registrado se existir exame de retorno com data a partir do início do afastamento.
 */
export function assessAbsence(
  absence: {
    cause: AbsenceCause;
    workRelation: WorkRelation;
    startsOn: string;
    endsOn: string | null;
    returnedOn: string | null;
    cancelledAt: string | Date | null;
  },
  returnExamDates: readonly string[],
  today: string,
  /** Cadeia contígua que termina neste afastamento (`chainContiguousAbsences`), se houver. */
  chain?: { startsOn: string; absences: number } | null,
): AbsenceAssessment {
  const status = absence.cancelledAt
    ? "cancelled"
    : absence.returnedOn
      ? "returned"
      : "ongoing";
  const ruleStart =
    chain && chain.absences > 1 && !absence.cancelledAt
      ? chain.startsOn
      : absence.startsOn;
  const lastDay = lastDayOf(absence);
  const knownDays = lastDay ? daysBetween(ruleStart, lastDay) + 1 : null;
  const reference = lastDay && lastDay < today ? lastDay : today;
  const elapsedDays = Math.max(0, daysBetween(ruleStart, reference) + 1);
  const chainText =
    ruleStart !== absence.startsOn
      ? ` Conta a cadeia de ${chain!.absences} afastamentos contíguos da mesma causa, desde ${formatIso(ruleStart)}.`
      : "";
  const recordedOn =
    [...returnExamDates].filter((d) => d >= absence.startsOn).sort()[0] ?? null;

  const base = {
    requiresMedicalConfirmation: true as const,
    reference: "NR-7 7.5.9" as const,
    recordedOn,
  };
  let returnExam: AbsenceAssessment["returnExam"];
  if (absence.cause === "other") {
    returnExam = {
      ...base,
      state: "not_applicable",
      mustBeDoneBefore: null,
      reason:
        "Afastamento por outro motivo: a regra do exame de retorno (doença ou acidente, NR-7 7.5.9) não se aplica automaticamente. O médico avalia o caso.",
    };
  } else if (lastDay) {
    const s = suggestReturnToWorkExam({
      absenceStartOn: ruleStart,
      lastAbsenceDayOn: lastDay,
    });
    returnExam = {
      ...base,
      state: s.required ? "required" : "not_required",
      mustBeDoneBefore: s.required ? s.mustBeDoneBefore : null,
      reason: absence.returnedOn
        ? `${s.reason}${chainText}`
        : `${s.reason}${chainText} Fim ${absence.endsOn ? "informado" : "não informado"}; o retorno ainda não foi confirmado.`,
    };
  } else if (elapsedDays >= RETURN_EXAM_MIN_DAYS) {
    returnExam = {
      ...base,
      state: "required",
      mustBeDoneBefore: null,
      reason: `Afastamento em andamento que já soma ${elapsedDays} dias (≥ 30): o exame de retorno será necessário antes de reassumir as funções.${chainText}`,
    };
  } else {
    returnExam = {
      ...base,
      state: "monitor",
      mustBeDoneBefore: null,
      reason: `Afastamento em andamento, sem data de fim, com ${elapsedDays} dia(s) até hoje. Se chegar a 30 dias, o exame de retorno será necessário (NR-7 7.5.9).${chainText}`,
    };
  }

  const duration = knownDays ?? elapsedDays;
  const socialSecurityReferral =
    absence.cause === "other" || status === "cancelled"
      ? null
      : absence.workRelation === "occupational" &&
          duration > SOCIAL_SECURITY_REFERRAL_DAYS
        ? {
            flagged: true,
            reason: `Afastamento informado como relacionado ao trabalho, com ${duration} dias (> 15). Para análise: a NR-7 7.5.19.5 c prevê o encaminhamento à Previdência Social pela organização, após informação do médico responsável pelo PCMSO, quando constatada doença relacionada ao trabalho. O sistema não decide nexo, incapacidade nem emite CAT, e não registra o encaminhamento como feito.`,
          }
        : {
            flagged: false,
            reason:
              absence.workRelation === "occupational"
                ? `Afastamento relacionado ao trabalho com ${duration} dia(s): abaixo do limite de 15 dias da NR-7 7.5.19.5 c.`
                : "A sinalização da NR-7 7.5.19.5 c só se aplica a doença ou acidente informado como relacionado ao trabalho.",
          };

  return {
    status,
    elapsedDays,
    knownDays,
    returnExam,
    socialSecurityReferral,
    chain:
      ruleStart !== absence.startsOn
        ? { startsOn: ruleStart, absences: chain!.absences, days: duration }
        : null,
  };
}

const formatIso = (iso: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// ── Cadeia de afastamentos contíguos (NOB-110, F6a, D6.2) ────────────────────

/** Posição do afastamento na cadeia contígua. */
export type AbsenceChainLink = {
  /** Início do primeiro afastamento da cadeia (ele mesmo quando sozinho). */
  startsOn: string;
  /** Afastamentos da cadeia até este, inclusive. */
  absences: number;
  /** Afastamento seguinte da mesma cadeia; `null` = este é o último (ou está sozinho). */
  continuesIn: string | null;
};

/**
 * Encadeia afastamentos contíguos (D6.2, padrão conservador): o seguinte começa no dia seguinte ao
 * último dia do anterior, mesmo funcionário, mesma causa (doença ou acidente), nenhum cancelado e
 * SEM retorno confirmado no anterior (retorno confirmado = o trabalhador voltou; a exigência do
 * exame daquele afastamento continua). Intervalo de um dia ou mais não soma; "outro motivo" nunca
 * encadeia. A pendência do exame de retorno fica no ÚLTIMO da cadeia, que conta a duração desde o
 * início do primeiro.
 */
export function chainContiguousAbsences(
  list: readonly {
    id: string;
    employeeId: string;
    cause: AbsenceCause;
    startsOn: string;
    endsOn: string | null;
    returnedOn: string | null;
    cancelledAt: string | Date | null;
  }[],
): Map<string, AbsenceChainLink> {
  const out = new Map<string, AbsenceChainLink>();
  const valid = list
    .filter((a) => !a.cancelledAt)
    .sort(
      (a, b) =>
        a.employeeId.localeCompare(b.employeeId) ||
        a.startsOn.localeCompare(b.startsOn) ||
        a.id.localeCompare(b.id),
    );
  let previous: (typeof valid)[number] | null = null;
  for (const a of valid) {
    const prevLink = previous ? out.get(previous.id)! : null;
    const prevLast = previous ? lastDayOf(previous) : null;
    const contiguous =
      previous !== null &&
      previous.employeeId === a.employeeId &&
      a.cause !== "other" &&
      previous.cause === a.cause &&
      previous.returnedOn === null &&
      prevLast !== null &&
      addDays(prevLast, 1) === a.startsOn;
    if (contiguous && previous && prevLink) {
      out.set(previous.id, { ...prevLink, continuesIn: a.id });
      out.set(a.id, {
        startsOn: prevLink.startsOn,
        absences: prevLink.absences + 1,
        continuesIn: null,
      });
    } else out.set(a.id, { startsOn: a.startsOn, absences: 1, continuesIn: null });
    previous = a;
  }
  return out;
}

export const RETURN_EXAM_STATE_LABELS: Record<ReturnExamState, string> = {
  not_applicable: "Regra de retorno não se aplica",
  not_required: "Exame de retorno não exigido pela regra dos 30 dias",
  monitor: "Acompanhar duração",
  required: "Exame de retorno sugerido (confirmação médica)",
};

// ── Vínculo do exame de retorno (NR-7 7.5.9) ────────────────────────────────

/**
 * Janela do vínculo (decisão de PRODUTO, não regra da norma): o exame de retorno vinculado foi
 * feito no dia do retorno ou até 15 dias antes, e nunca antes do início do afastamento. A NR-7
 * 7.5.9 só exige o exame "antes que o empregado reassuma"; o limite inferior evita vincular um
 * exame antigo, que não avaliou o retorno. Mudar o valor exige migration (trigger da 0103).
 */
export const RETURN_EXAM_LINK_WINDOW_DAYS = 15;

export const RETURN_EXAM_LINK_STATUSES = [
  "return_exam_required",
  "linked",
  "linked_late",
  "missing",
  "not_required",
] as const;
export type ReturnExamLinkStatus = (typeof RETURN_EXAM_LINK_STATUSES)[number];
/** Pendentes: exame exigido ainda antes do retorno, ou retorno confirmado sem exame vinculado. */
export const PENDING_RETURN_EXAM_STATUSES: readonly ReturnExamLinkStatus[] = [
  "return_exam_required",
  "missing",
];

export const RETURN_EXAM_LINK_STATUS_LABELS: Record<ReturnExamLinkStatus, string> = {
  return_exam_required: "Exame de retorno exigido antes de reassumir",
  linked: "Exame de retorno vinculado",
  linked_late: "Exame de retorno vinculado, cumprido com atraso",
  missing: "Retorno confirmado sem exame de retorno vinculado",
  not_required: "Exame de retorno não exigido pela regra",
};

/** Exame de retorno ao trabalho do funcionário: só id e data (nada clínico). */
export type ReturnExamRef = {
  id: string;
  performedAt: string;
  /** Afastamento ao qual o exame já está vinculado, se houver. */
  linkedAbsenceId: string | null;
};

export type ReturnExamLinkView = {
  status: ReturnExamLinkStatus;
  reason: string;
  /**
   * NOB-110 (F6a, D6.6): prazo do exame de retorno quando exigido = dia seguinte ao último dia de
   * ausência (com retorno confirmado, a data do retorno). `null` sem data de fim ("em andamento")
   * ou quando o exame não é exigido neste afastamento.
   */
  dueOn: string | null;
  examId: string | null;
  examPerformedAt: string | null;
  /** Janela aceita para o vínculo; só com retorno confirmado. */
  window: { from: string; to: string } | null;
  /** Exames de retorno do funcionário que cabem na janela e estão livres. */
  candidates: { id: string; performedAt: string }[];
  /**
   * NOB-110 (F6a, D6.3): exames de retorno livres feitos DEPOIS do retorno confirmado, que só
   * entram como "cumprido com atraso", com motivo.
   */
  lateCandidates: { id: string; performedAt: string }[];
  reference: "NR-7 7.5.9";
};

export function returnExamLinkWindow(absence: {
  startsOn: string;
  returnedOn: string | null;
}): { from: string; to: string } | null {
  if (!absence.returnedOn) return null;
  const earliest = addDays(absence.returnedOn, -RETURN_EXAM_LINK_WINDOW_DAYS);
  return {
    from: earliest > absence.startsOn ? earliest : absence.startsOn,
    to: absence.returnedOn,
  };
}

export type ReturnExamLinkRejection =
  | "cancelled"
  | "not_returned"
  | "other_employee"
  | "wrong_type"
  | "out_of_window"
  | "not_late"
  | "after_next_absence";

export const RETURN_EXAM_LINK_REJECTION_MESSAGES: Record<
  ReturnExamLinkRejection,
  string
> = {
  cancelled: "Afastamento cancelado não recebe vínculo de exame.",
  not_returned:
    "Confirme o retorno antes de vincular o exame de retorno: a janela do vínculo parte da data do retorno.",
  other_employee: "O exame é de outro funcionário.",
  wrong_type: "Só um exame do tipo retorno ao trabalho pode ser vinculado.",
  out_of_window: `O exame precisa ter sido feito no dia do retorno ou até ${RETURN_EXAM_LINK_WINDOW_DAYS} dias antes, e não antes do início do afastamento. Exame feito depois do retorno: use o vínculo com atraso, com o motivo.`,
  not_late:
    "O vínculo com atraso é só para exame feito depois da data do retorno. Exame feito até o dia do retorno usa o vínculo normal.",
  after_next_absence:
    "O exame com atraso precisa ser anterior ao início do afastamento seguinte do funcionário.",
};

/**
 * Início do afastamento seguinte de cada afastamento (mesmo funcionário, não cancelado). Limite
 * superior do vínculo com atraso (revisão F6a, P2).
 */
export function nextAbsenceStarts(
  list: readonly {
    id: string;
    employeeId: string;
    startsOn: string;
    cancelledAt: string | Date | null;
  }[],
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const valid = list.filter((a) => !a.cancelledAt);
  for (const a of list) {
    const next = valid
      .filter(
        (b) => b.employeeId === a.employeeId && b.id !== a.id && b.startsOn > a.startsOn,
      )
      .map((b) => b.startsOn)
      .sort()[0];
    out.set(a.id, next ?? null);
  }
  return out;
}

/**
 * Regra fechada do vínculo: mesmo funcionário, tipo retorno ao trabalho e data na janela. Com
 * `late` (NOB-110, F6a, D6.3), o exame é posterior ao retorno: vínculo "cumprido com atraso", que
 * nunca vira "no prazo". O motivo é conferido no schema e no banco.
 */
export function checkReturnExamLink(
  absence: {
    employeeId: string;
    startsOn: string;
    returnedOn: string | null;
    cancelledAt: string | Date | null;
  },
  exam: { employeeId: string; examType: string; performedAt: string },
  /** `nextStartsOn`: início do afastamento seguinte; o exame com atraso é anterior a ele. */
  options: { late?: boolean; nextStartsOn?: string | null } = {},
): { ok: true } | { ok: false; reason: ReturnExamLinkRejection } {
  if (absence.cancelledAt) return { ok: false, reason: "cancelled" };
  const window = returnExamLinkWindow(absence);
  if (!window) return { ok: false, reason: "not_returned" };
  if (exam.employeeId !== absence.employeeId)
    return { ok: false, reason: "other_employee" };
  if (exam.examType !== "return_to_work") return { ok: false, reason: "wrong_type" };
  if (options.late) {
    if (exam.performedAt <= window.to) return { ok: false, reason: "not_late" };
    if (options.nextStartsOn && exam.performedAt >= options.nextStartsOn)
      return { ok: false, reason: "after_next_absence" };
    return { ok: true };
  }
  if (exam.performedAt < window.from || exam.performedAt > window.to)
    return { ok: false, reason: "out_of_window" };
  return { ok: true };
}

/**
 * Situação derivada do exame de retorno do afastamento (NR-7 7.5.9: ausência ≥ 30 dias por
 * doença ou acidente, ocupacional ou não). Nunca bloqueia o registro do retorno: é aviso e
 * pendência. `exams` são os exames de retorno ao trabalho do funcionário (id e data).
 * - `linked`: há exame vinculado que ainda cumpre a regra do vínculo;
 * - `not_required`: cancelado, outro motivo ou menos de 30 dias (em andamento abaixo de 30 dias
 *   também, até chegar a 30);
 * - `return_exam_required`: exigido e o retorno ainda não foi confirmado;
 * - `missing`: exigido, retorno confirmado e nenhum exame vinculado.
 */
export function assessReturnExamLink(
  absence: {
    id: string;
    employeeId: string;
    startsOn: string;
    endsOn?: string | null;
    returnedOn: string | null;
    cancelledAt: string | Date | null;
    returnExamId: string | null;
    /** NOB-110 (F6a): `late` = vínculo com atraso; nulo (legado) = janela. */
    returnExamLinkBasis?: "window" | "late" | null;
  },
  assessment: Pick<AbsenceAssessment, "status" | "returnExam">,
  exams: readonly ReturnExamRef[],
  /** Afastamento seguinte da cadeia contígua (D6.2): a pendência fica no último. */
  continuesIn: string | null = null,
  /** Início do afastamento seguinte (qualquer causa): limite do vínculo com atraso. */
  nextStartsOn: string | null = null,
): ReturnExamLinkView {
  const window = absence.cancelledAt ? null : returnExamLinkWindow(absence);
  const candidates = window
    ? exams
        .filter(
          (e) =>
            e.performedAt >= window.from &&
            e.performedAt <= window.to &&
            (e.linkedAbsenceId === null || e.linkedAbsenceId === absence.id),
        )
        .map((e) => ({ id: e.id, performedAt: e.performedAt }))
        .sort((a, b) => (a.performedAt < b.performedAt ? 1 : -1))
    : [];
  const returnedOn = absence.returnedOn;
  const lateCandidates =
    window && returnedOn
      ? exams
          .filter(
            (e) =>
              e.performedAt > returnedOn &&
              (nextStartsOn === null || e.performedAt < nextStartsOn) &&
              (e.linkedAbsenceId === null || e.linkedAbsenceId === absence.id),
          )
          .map((e) => ({ id: e.id, performedAt: e.performedAt }))
          .sort((a, b) => (a.performedAt < b.performedAt ? -1 : 1))
      : [];
  const lastDay = lastDayOf({
    endsOn: absence.endsOn ?? null,
    returnedOn: absence.returnedOn,
  });
  const required = assessment.returnExam.state === "required" && !continuesIn;
  const base = {
    window,
    candidates,
    lateCandidates,
    reference: "NR-7 7.5.9" as const,
    dueOn: required && lastDay ? addDays(lastDay, 1) : null,
  };
  const linked = absence.returnExamId
    ? (exams.find((e) => e.id === absence.returnExamId) ?? null)
    : null;
  const late = absence.returnExamLinkBasis === "late";
  const linkHolds =
    !!linked &&
    checkReturnExamLink(
      absence,
      {
        employeeId: absence.employeeId,
        examType: "return_to_work",
        performedAt: linked.performedAt,
      },
      { late, nextStartsOn },
    ).ok;
  if (assessment.status === "cancelled")
    return {
      ...base,
      dueOn: null,
      status: "not_required",
      reason: "Afastamento cancelado.",
      examId: null,
      examPerformedAt: null,
    };
  if (linked && linkHolds)
    return {
      ...base,
      status: late ? "linked_late" : "linked",
      reason: late
        ? `Exame de retorno feito em ${linked.performedAt}, depois do retorno de ${absence.returnedOn}: vinculado como cumprido com atraso (NR-7 7.5.9 pede o exame antes de reassumir).`
        : `Exame de retorno feito em ${linked.performedAt} vinculado ao retorno de ${absence.returnedOn}.`,
      examId: linked.id,
      examPerformedAt: linked.performedAt,
    };
  if (continuesIn && assessment.returnExam.state !== "not_applicable")
    return {
      ...base,
      status: "not_required",
      reason:
        "O afastamento continua no seguinte, sem dia de trabalho entre eles e pela mesma causa: o exame de retorno é avaliado no último afastamento da cadeia, que conta a duração total.",
      examId: null,
      examPerformedAt: null,
    };
  const staleLink = absence.returnExamId
    ? " O exame vinculado deixou de cumprir a regra do vínculo (tipo ou data alterados) e não conta."
    : "";
  if (assessment.returnExam.state !== "required")
    return {
      ...base,
      status: "not_required",
      reason: `${assessment.returnExam.reason}${staleLink}`,
      examId: null,
      examPerformedAt: null,
    };
  if (!absence.returnedOn)
    return {
      ...base,
      status: "return_exam_required",
      reason: `Ausência de 30 dias ou mais por doença ou acidente: o exame de retorno é feito antes de reassumir as funções (NR-7 7.5.9). O registro do retorno não é bloqueado.${staleLink}`,
      examId: null,
      examPerformedAt: null,
    };
  return {
    ...base,
    status: "missing",
    reason: `Retorno confirmado em ${absence.returnedOn} sem exame de retorno vinculado. Vincule o exame feito antes de reassumir ou registre-o no cadastro de exames.${staleLink}`,
    examId: null,
    examPerformedAt: null,
  };
}

export const RETURN_EXAM_LATE_REASON_MIN = 10;
export const RETURN_EXAM_LATE_REASON_MAX = 1000;

export const absenceReturnExamSchema = z
  .object({
    healthExamId: z.union([requiredUuid("Exame inválido."), z.null()], {
      error: "Informe o exame de retorno ou null para desfazer o vínculo.",
    }),
    /**
     * NOB-110 (F6a, D6.3): exame feito depois do retorno. Vínculo "cumprido com atraso", com o
     * motivo administrativo (sem dado clínico).
     */
    late: z
      .object({
        reason: z
          .string({ error: "Informe o motivo do vínculo com atraso." })
          .trim()
          .min(
            RETURN_EXAM_LATE_REASON_MIN,
            "Descreva o motivo do atraso (mínimo de 10 caracteres).",
          )
          .max(RETURN_EXAM_LATE_REASON_MAX, "Máximo de 1000 caracteres."),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => !(v.late && v.healthExamId === null), {
    path: ["late"],
    message: "O vínculo com atraso exige o exame de retorno.",
  });
export type AbsenceReturnExamValues = z.output<typeof absenceReturnExamSchema>;

export const absenceListFilterSchema = z
  .object({
    returnExam: z
      .enum(["pending", ...RETURN_EXAM_LINK_STATUSES], {
        error:
          "Filtro inválido (pending, return_exam_required, linked, linked_late, missing, not_required).",
      })
      .optional(),
  })
  .strict();
export type AbsenceListFilter = z.output<typeof absenceListFilterSchema>;

/** Filtro "pendentes" (ou uma situação exata) sobre a situação derivada. */
export function matchesReturnExamFilter(
  status: ReturnExamLinkStatus,
  filter: AbsenceListFilter["returnExam"],
): boolean {
  if (!filter) return true;
  if (filter === "pending") return PENDING_RETURN_EXAM_STATUSES.includes(status);
  return status === filter;
}

// ── Área clínica (atestado e CID) ────────────────────────────────────────────

export const absenceClinicalNoteSchema = z
  .object({
    cid: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-TV-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$/, "CID-10 inválido (ex.: M54.5).")
      .optional()
      .or(z.literal("").transform(() => undefined)),
    workerAuthorization: z
      .string()
      .trim()
      .max(1000, "Máximo de 1.000 caracteres.")
      .optional(),
    content: z.string().trim().max(5000, "Máximo de 5.000 caracteres.").optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.cid && !v.workerAuthorization)
      ctx.addIssue({
        code: "custom",
        path: ["workerAuthorization"],
        message:
          "O CID só é registrado com a autorização do trabalhador (referência do termo).",
      });
    if (!v.cid && !v.content)
      ctx.addIssue({
        code: "custom",
        path: ["content"],
        message: "Informe o conteúdo do atestado ou o CID autorizado.",
      });
  });
export type AbsenceClinicalNoteValues = z.output<typeof absenceClinicalNoteSchema>;
