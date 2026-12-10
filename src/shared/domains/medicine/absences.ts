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
): AbsenceAssessment {
  const status = absence.cancelledAt
    ? "cancelled"
    : absence.returnedOn
      ? "returned"
      : "ongoing";
  const lastDay = lastDayOf(absence);
  const knownDays = lastDay ? daysBetween(absence.startsOn, lastDay) + 1 : null;
  const reference = lastDay && lastDay < today ? lastDay : today;
  const elapsedDays = Math.max(0, daysBetween(absence.startsOn, reference) + 1);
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
      absenceStartOn: absence.startsOn,
      lastAbsenceDayOn: lastDay,
    });
    returnExam = {
      ...base,
      state: s.required ? "required" : "not_required",
      mustBeDoneBefore: s.required ? s.mustBeDoneBefore : null,
      reason: absence.returnedOn
        ? s.reason
        : `${s.reason} Fim ${absence.endsOn ? "informado" : "não informado"}; o retorno ainda não foi confirmado.`,
    };
  } else if (elapsedDays >= RETURN_EXAM_MIN_DAYS) {
    returnExam = {
      ...base,
      state: "required",
      mustBeDoneBefore: null,
      reason: `Afastamento em andamento que já soma ${elapsedDays} dias (≥ 30): o exame de retorno será necessário antes de reassumir as funções.`,
    };
  } else {
    returnExam = {
      ...base,
      state: "monitor",
      mustBeDoneBefore: null,
      reason: `Afastamento em andamento, sem data de fim, com ${elapsedDays} dia(s) até hoje. Se chegar a 30 dias, o exame de retorno será necessário (NR-7 7.5.9).`,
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

  return { status, elapsedDays, knownDays, returnExam, socialSecurityReferral };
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
  examId: string | null;
  examPerformedAt: string | null;
  /** Janela aceita para o vínculo; só com retorno confirmado. */
  window: { from: string; to: string } | null;
  /** Exames de retorno do funcionário que cabem na janela e estão livres. */
  candidates: { id: string; performedAt: string }[];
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
  | "out_of_window";

export const RETURN_EXAM_LINK_REJECTION_MESSAGES: Record<
  ReturnExamLinkRejection,
  string
> = {
  cancelled: "Afastamento cancelado não recebe vínculo de exame.",
  not_returned:
    "Confirme o retorno antes de vincular o exame de retorno: a janela do vínculo parte da data do retorno.",
  other_employee: "O exame é de outro funcionário.",
  wrong_type: "Só um exame do tipo retorno ao trabalho pode ser vinculado.",
  out_of_window: `O exame precisa ter sido feito no dia do retorno ou até ${RETURN_EXAM_LINK_WINDOW_DAYS} dias antes, e não antes do início do afastamento.`,
};

/** Regra fechada do vínculo: mesmo funcionário, tipo retorno ao trabalho e data na janela. */
export function checkReturnExamLink(
  absence: {
    employeeId: string;
    startsOn: string;
    returnedOn: string | null;
    cancelledAt: string | Date | null;
  },
  exam: { employeeId: string; examType: string; performedAt: string },
): { ok: true } | { ok: false; reason: ReturnExamLinkRejection } {
  if (absence.cancelledAt) return { ok: false, reason: "cancelled" };
  const window = returnExamLinkWindow(absence);
  if (!window) return { ok: false, reason: "not_returned" };
  if (exam.employeeId !== absence.employeeId)
    return { ok: false, reason: "other_employee" };
  if (exam.examType !== "return_to_work") return { ok: false, reason: "wrong_type" };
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
    returnedOn: string | null;
    cancelledAt: string | Date | null;
    returnExamId: string | null;
  },
  assessment: Pick<AbsenceAssessment, "status" | "returnExam">,
  exams: readonly ReturnExamRef[],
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
  const base = { window, candidates, reference: "NR-7 7.5.9" as const };
  const linked = absence.returnExamId
    ? (exams.find((e) => e.id === absence.returnExamId) ?? null)
    : null;
  const linkHolds =
    !!linked &&
    checkReturnExamLink(absence, {
      employeeId: absence.employeeId,
      examType: "return_to_work",
      performedAt: linked.performedAt,
    }).ok;
  if (assessment.status === "cancelled")
    return {
      ...base,
      status: "not_required",
      reason: "Afastamento cancelado.",
      examId: null,
      examPerformedAt: null,
    };
  if (linked && linkHolds)
    return {
      ...base,
      status: "linked",
      reason: `Exame de retorno feito em ${linked.performedAt} vinculado ao retorno de ${absence.returnedOn}.`,
      examId: linked.id,
      examPerformedAt: linked.performedAt,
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

export const absenceReturnExamSchema = z
  .object({
    healthExamId: z.union([requiredUuid("Exame inválido."), z.null()], {
      error: "Informe o exame de retorno ou null para desfazer o vínculo.",
    }),
  })
  .strict();

export const absenceListFilterSchema = z
  .object({
    returnExam: z
      .enum(["pending", ...RETURN_EXAM_LINK_STATUSES], {
        error:
          "Filtro inválido (pending, return_exam_required, linked, missing, not_required).",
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
