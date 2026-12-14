/**
 * Mudança de riscos ocupacionais (NR-7 7.5.10; NOB-110, F6a, lacuna 5). Puro: sem banco.
 *
 * O histórico de lotação (`employee_assignment_changes`) é escrito por gatilho em toda troca de
 * GES, função ou empresa. Aqui ficam:
 * - a comparação do sistema entre os riscos do GES/função antigo e do novo (D5.1);
 * - a situação derivada de cada mudança (pendência), nunca persistida;
 * - o casamento com os exames de mudança de riscos (`change_of_function`).
 *
 * Padrões conservadores do desenho 08 (§6.3): base indisponível, risco pendente, fonte desatualizada
 * ou GES/função sem riscos validados → `unknown` ("a avaliar"), nunca "sem mudança"; troca de
 * empresa não é mudança de risco (D5.4: admissional na nova empresa, pelo cronograma); nada
 * bloqueia o RH (D5.6); a dispensa é só do coordenador em vigor, com justificativa (D5.5).
 *
 * Privacidade: só tipo e descrição dos riscos do PGR, datas e situação. Nada clínico.
 */
import { z } from "zod";

import { todayInSaoPaulo } from "@/shared/dates";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { addDays } from "./nr7-schedule-rules";
import { riskMatchesScope } from "./risk-absence";
import {
  canUseMedicalRisk,
  type MedicalRiskStatus,
  type SourceFreshness,
} from "./risk-sources";

/** Janela do exame antes da data da mudança (D5.2; regra só do app, muda sem migration). */
export const RISK_CHANGE_WINDOW_DAYS = 30;
export const RISK_CHANGE_JUSTIFICATION_MIN = 20;
export const RISK_CHANGE_JUSTIFICATION_MAX = 2000;
export const RISK_CHANGE_REFERENCE = "NR-7 7.5.10" as const;

export const RISK_COMPARISON_OUTCOMES = [
  "changed",
  "unchanged",
  "unknown",
  "company_change",
] as const;
export type RiskComparisonOutcome = (typeof RISK_COMPARISON_OUTCOMES)[number];

export const RISK_ASSESSMENT_KINDS = [
  "system_comparison",
  "medical_waiver",
  "medical_required",
] as const;
export type RiskAssessmentKind = (typeof RISK_ASSESSMENT_KINDS)[number];

export type RiskChangeStatus =
  | "not_required"
  | "to_assess"
  | "required"
  | "overdue"
  | "done"
  | "done_late"
  | "waived";

export const RISK_CHANGE_STATUS_LABELS: Record<RiskChangeStatus, string> = {
  not_required: "Exame de mudança de riscos não exigido",
  to_assess: "Mudança de riscos a avaliar",
  required: "Exame de mudança de riscos exigido",
  overdue: "Exame de mudança de riscos atrasado",
  done: "Exame de mudança de riscos realizado",
  done_late: "Exame de mudança de riscos realizado com atraso",
  waived: "Dispensado pelo médico coordenador",
};

/** Situações que são pendência (painel, `/pending-items` e cronograma anual). */
export const PENDING_RISK_CHANGE_STATUSES: readonly RiskChangeStatus[] = [
  "to_assess",
  "required",
  "overdue",
];

export const RISK_CHANGE_NO_CLINICAL_DATA_NOTICE =
  "Mostra só a mudança de lotação, o prazo e a situação do exame de mudança de riscos (NR-7 7.5.10). Nenhum resultado, aptidão ou diagnóstico.";

// ── Comparação do sistema (D5.1) ─────────────────────────────────────────────

export type AssignmentScope = {
  gesId: string | null;
  gesName: string | null;
  jobRole: string | null;
};

export type RiskChangeSource = {
  id: string;
  version: string;
  fingerprint: string | null;
  superseded: boolean;
  freshness: SourceFreshness;
  risks: {
    status: string;
    content: {
      exposureGroup: string;
      jobRole?: string;
      originGesId?: string;
      description: string;
      agentType: string;
    };
  }[];
};

export type ComparedRisk = { agentType: string; description: string };

export type RiskComparison = {
  outcome: RiskComparisonOutcome;
  previousRisks: ComparedRisk[] | null;
  newRisks: ComparedRisk[] | null;
  basisSources: { id: string; version: string; fingerprint: string | null }[] | null;
  reason: string;
};

const norm = (value: string | null | undefined) =>
  (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
const riskKey = (r: ComparedRisk) => `${r.agentType}\u0000${norm(r.description)}`;

function scopeRisks(sources: readonly RiskChangeSource[], scope: AssignmentScope) {
  const validated: ComparedRisk[] = [];
  let pending = 0;
  for (const source of sources)
    for (const risk of source.risks) {
      if (!riskMatchesScope(risk.content, scope)) continue;
      if (risk.status === "pending") pending += 1;
      else if (canUseMedicalRisk(risk.status as MedicalRiskStatus, source.freshness))
        validated.push({
          agentType: risk.content.agentType,
          description: risk.content.description.trim(),
        });
    }
  const seen = new Set<string>();
  const unique = validated
    .filter((r) => {
      const key = riskKey(r);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => riskKey(a).localeCompare(riskKey(b)));
  return { validated: unique, pending };
}

/**
 * Compara os riscos validados do GES/função antigo e do novo na mesma empresa. Conservador: só
 * "changed" ou "unchanged" com base conferível e riscos validados nos dois lados; o resto é
 * "unknown" (a avaliar pelo coordenador). Troca de empresa = "company_change" (D5.4).
 */
export function compareAssignmentRisks(input: {
  sources: readonly RiskChangeSource[];
  previous: AssignmentScope;
  next: AssignmentScope;
  companyChanged: boolean;
}): RiskComparison {
  const live = input.sources.filter((s) => !s.superseded);
  const basisSources = live
    .map((s) => ({ id: s.id, version: s.version, fingerprint: s.fingerprint }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const unknown = (reason: string): RiskComparison => ({
    outcome: "unknown",
    previousRisks: null,
    newRisks: null,
    basisSources: basisSources.length ? basisSources : null,
    reason,
  });
  if (input.companyChanged)
    return {
      outcome: "company_change",
      previousRisks: null,
      newRisks: null,
      basisSources: null,
      reason:
        "Troca de empresa: não é mudança de riscos na mesma organização. O admissional na nova empresa segue pelo cronograma (MED-07).",
    };
  if (!input.previous.gesId || !input.next.gesId)
    return unknown(
      "Lotação sem GES antes ou depois da mudança: o sistema não tem como comparar os riscos.",
    );
  if (!live.length)
    return unknown("A empresa não tem base de riscos vigente para a Medicina.");
  if (live.some((s) => s.freshness !== "current" && s.freshness !== "external_reference"))
    return unknown(
      "Há fonte de riscos desatualizada ou indisponível em relação ao PGR de origem: a comparação não é feita sobre base desatualizada.",
    );
  // Revisão F6a (P2): risco do GES antigo ou novo com função preenchida que não casa com a função
  // de nenhum dos lados ("Pintor" × "Pintor Industrial") não é descartado em silêncio: a
  // comparação fica "a avaliar".
  const sides = [input.previous, input.next];
  const roleMismatch = live.some((s) =>
    s.risks.some((r) => {
      const role = norm(r.content.jobRole);
      if (!role || r.status === "rejected") return false;
      const inGes = sides.some((side) =>
        riskMatchesScope({ ...r.content, jobRole: undefined }, side),
      );
      return inGes && sides.every((side) => norm(side.jobRole) !== role);
    }),
  );
  if (roleMismatch)
    return unknown(
      "Há risco do GES com função que não corresponde à função antiga nem à nova: a comparação aguarda a avaliação do médico.",
    );
  const before = scopeRisks(live, input.previous);
  const after = scopeRisks(live, input.next);
  if (before.pending || after.pending)
    return unknown(
      "Há risco pendente de validação no GES/função antigo ou novo: a comparação aguarda a validação.",
    );
  if (!before.validated.length || !after.validated.length)
    return unknown(
      "Sem riscos validados no GES/função antigo ou novo: a ausência de risco não é presumida.",
    );
  const a = before.validated.map(riskKey).join("\u0001");
  const b = after.validated.map(riskKey).join("\u0001");
  return {
    outcome: a === b ? "unchanged" : "changed",
    previousRisks: before.validated,
    newRisks: after.validated,
    basisSources,
    reason:
      a === b
        ? "Os riscos validados do GES/função novo são os mesmos do antigo."
        : "Os riscos validados do GES/função novo são diferentes dos do antigo: o exame de mudança de riscos é feito antes da data da mudança (NR-7 7.5.10).",
  };
}

// ── Situação derivada ────────────────────────────────────────────────────────

export type RiskChangeInput = {
  id: string;
  employeeId: string;
  companyId: string;
  previousCompanyId: string | null;
  effectiveOn: string;
  recordedAt: string;
};

export type RiskChangeAssessmentInput = {
  changeId: string;
  kind: RiskAssessmentKind;
  outcome: RiskComparisonOutcome;
  recordedAt: string;
};

export type RiskChangeExam = {
  id: string;
  employeeId: string;
  companyId: string | null;
  performedAt: string;
};

export type RiskChangeView = {
  changeId: string;
  employeeId: string;
  /** Empresa da mudança (a nova). */
  companyId: string;
  effectiveOn: string;
  status: RiskChangeStatus;
  statusLabel: string;
  /** Prazo do exame = data da mudança (7.5.10), quando o exame é exigido ou está a avaliar. */
  deadline: string | null;
  /** Início da janela aceita para o exame (D5.2). */
  windowFrom: string | null;
  basis: "medical" | "system" | "none";
  outcome: RiskComparisonOutcome | null;
  examId: string | null;
  examPerformedAt: string | null;
  reason: string;
  reference: typeof RISK_CHANGE_REFERENCE;
};

const byRecorded = <T extends { recordedAt: string }>(a: T, b: T) =>
  a.recordedAt.localeCompare(b.recordedAt);

/** Exigência pela avaliação mais recente: a do médico prevalece sobre a do sistema. */
function requirementOf(assessments: readonly RiskChangeAssessmentInput[]): {
  requirement: "required" | "not_required" | "to_assess" | "waived";
  basis: RiskChangeView["basis"];
  outcome: RiskComparisonOutcome | null;
  reason: string;
} {
  const medical = assessments
    .filter((a) => a.kind !== "system_comparison")
    .sort(byRecorded)
    .at(-1);
  if (medical)
    return medical.kind === "medical_waiver"
      ? {
          requirement: "waived",
          basis: "medical",
          outcome: medical.outcome,
          reason:
            "O médico coordenador registrou que esta mudança não exige exame, com justificativa.",
        }
      : {
          requirement: "required",
          basis: "medical",
          outcome: medical.outcome,
          reason: "O médico coordenador registrou que esta mudança exige o exame.",
        };
  const system = assessments
    .filter((a) => a.kind === "system_comparison")
    .sort(byRecorded)
    .at(-1);
  if (!system)
    return {
      requirement: "to_assess",
      basis: "none",
      outcome: null,
      reason:
        "Mudança registrada sem comparação de riscos (fora do sistema ou sem o módulo de Medicina na data): a avaliar pelo médico coordenador.",
    };
  switch (system.outcome) {
    case "changed":
      return {
        requirement: "required",
        basis: "system",
        outcome: "changed",
        reason:
          "Os riscos do GES/função mudaram: o exame de mudança de riscos é feito antes da data da mudança.",
      };
    case "unchanged":
      return {
        requirement: "not_required",
        basis: "system",
        outcome: "unchanged",
        reason: "Os riscos validados não mudaram com a nova lotação.",
      };
    case "company_change":
      return {
        requirement: "not_required",
        basis: "system",
        outcome: "company_change",
        reason:
          "Troca de empresa: o admissional na nova empresa segue pelo cronograma; não é mudança de riscos (D5.4).",
      };
    default:
      return {
        requirement: "to_assess",
        basis: "system",
        outcome: "unknown",
        reason:
          "O sistema não conseguiu comparar os riscos (base indisponível, risco pendente ou sem riscos validados): a avaliar pelo médico coordenador. Na dúvida, o exame segue exigido.",
      };
  }
}

/**
 * Situação de cada mudança na data `today`. Casamento com exames `change_of_function` não anulados
 * do MESMO trabalhador na empresa NOVA; cada exame cumpre uma mudança só:
 * 1. no prazo: exame entre `data − 30 dias` e a data da mudança (o mais antigo livre);
 * 2. com atraso: exame depois da data, e antes da mudança seguinte do trabalhador.
 * Exame anterior à janela não cumpre (padrão conservador).
 */
export function deriveRiskChanges(input: {
  changes: readonly RiskChangeInput[];
  assessments: readonly RiskChangeAssessmentInput[];
  exams: readonly RiskChangeExam[];
  today: string;
}): RiskChangeView[] {
  const sorted = [...input.changes].sort(
    (a, b) =>
      a.employeeId.localeCompare(b.employeeId) ||
      a.effectiveOn.localeCompare(b.effectiveOn) ||
      a.recordedAt.localeCompare(b.recordedAt) ||
      a.id.localeCompare(b.id),
  );
  const req = new Map(
    sorted.map((c) => [
      c.id,
      requirementOf(input.assessments.filter((a) => a.changeId === c.id)),
    ]),
  );
  const nextOf = new Map<string, string | null>();
  sorted.forEach((c, i) => {
    const next = sorted.slice(i + 1).find((n) => n.employeeId === c.employeeId);
    nextOf.set(c.id, next ? next.effectiveOn : null);
  });
  const exams = [...input.exams].sort(
    (a, b) => a.performedAt.localeCompare(b.performedAt) || a.id.localeCompare(b.id),
  );
  const used = new Set<string>();
  const match = new Map<string, { exam: RiskChangeExam; late: boolean }>();
  const open = sorted.filter((c) => {
    const r = req.get(c.id)!.requirement;
    return r === "required" || r === "to_assess";
  });
  const pick = (c: RiskChangeInput, ok: (e: RiskChangeExam) => boolean) =>
    exams.find(
      (e) =>
        !used.has(e.id) &&
        e.employeeId === c.employeeId &&
        e.companyId === c.companyId &&
        e.performedAt <= input.today &&
        ok(e),
    );
  for (const c of open) {
    const from = addDays(c.effectiveOn, -RISK_CHANGE_WINDOW_DAYS);
    const exam = pick(c, (e) => e.performedAt >= from && e.performedAt <= c.effectiveOn);
    if (exam) {
      used.add(exam.id);
      match.set(c.id, { exam, late: false });
    }
  }
  for (const c of open) {
    if (match.has(c.id)) continue;
    const next = nextOf.get(c.id) ?? null;
    const exam = pick(
      c,
      (e) => e.performedAt > c.effectiveOn && (next === null || e.performedAt < next),
    );
    if (exam) {
      used.add(exam.id);
      match.set(c.id, { exam, late: true });
    }
  }

  return sorted.map((c) => {
    const r = req.get(c.id)!;
    const windowFrom = addDays(c.effectiveOn, -RISK_CHANGE_WINDOW_DAYS);
    const base = {
      changeId: c.id,
      companyId: c.companyId,
      employeeId: c.employeeId,
      effectiveOn: c.effectiveOn,
      basis: r.basis,
      outcome: r.outcome,
      reference: RISK_CHANGE_REFERENCE as typeof RISK_CHANGE_REFERENCE,
    };
    const view = (
      status: RiskChangeStatus,
      reason: string,
      extra: Partial<RiskChangeView> = {},
    ): RiskChangeView => ({
      ...base,
      status,
      statusLabel: RISK_CHANGE_STATUS_LABELS[status],
      deadline: null,
      windowFrom: null,
      examId: null,
      examPerformedAt: null,
      reason,
      ...extra,
    });
    if (r.requirement === "waived") return view("waived", r.reason);
    if (r.requirement === "not_required") return view("not_required", r.reason);
    const m = match.get(c.id);
    if (m)
      return view(
        m.late ? "done_late" : "done",
        m.late
          ? `Exame de mudança de riscos feito em ${m.exam.performedAt}, depois da data da mudança (${c.effectiveOn}): cumprido com atraso.`
          : `Exame de mudança de riscos feito em ${m.exam.performedAt}, antes da data da mudança (${c.effectiveOn}).`,
        {
          deadline: c.effectiveOn,
          windowFrom,
          examId: m.exam.id,
          examPerformedAt: m.exam.performedAt,
        },
      );
    if (r.requirement === "to_assess")
      return view("to_assess", r.reason, { deadline: c.effectiveOn, windowFrom });
    return view(
      input.today > c.effectiveOn ? "overdue" : "required",
      `${r.reason} Prazo: ${c.effectiveOn}. Sem exame de mudança de riscos registrado na empresa a partir de ${windowFrom}. O cadastro não é bloqueado.`,
      { deadline: c.effectiveOn, windowFrom },
    );
  });
}

// ── Entradas (Zod) ──────────────────────────────────────────────────────────

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (v: string) =>
  ISO.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/**
 * Data da mudança de lotação (D5.3): não futura. Para planejar, a simulação (`preview`) responde
 * antes de salvar. Vazio = hoje (o gatilho usa hoje em São Paulo).
 */
export const assignmentEffectiveOnSchema = z.preprocess(
  (v) => (v === "" || v === null ? undefined : v),
  z
    .string({ error: "Data da mudança inválida." })
    .refine(isRealDate, "Data da mudança inválida.")
    .refine(
      (v) => v <= todayInSaoPaulo(),
      "A data da mudança não pode ser no futuro. Para planejar, use a simulação antes de salvar.",
    )
    .optional(),
);

/** Campo `assignmentEffectiveOn` do PUT do funcionário (o resto do corpo é o cadastro). */
export const employeeAssignmentDateSchema = z.object({
  assignmentEffectiveOn: assignmentEffectiveOnSchema,
});

/** Lê a data da mudança do corpo do PUT/Server Action do funcionário (não futura; vazio = hoje). */
export function parseAssignmentEffectiveOn(input: unknown): string | undefined {
  const body = input && typeof input === "object" ? input : {};
  return employeeAssignmentDateSchema.parse({
    assignmentEffectiveOn: (body as { assignmentEffectiveOn?: unknown })
      .assignmentEffectiveOn,
  }).assignmentEffectiveOn;
}

const optionalUuid = (message: string) =>
  z.preprocess(
    (v) => (v === "" ? null : v),
    z.union([requiredUuid(message), z.null()]).optional(),
  );

/** Simulação (só leitura) da troca de GES/função na mesma empresa. */
export const assignmentPreviewSchema = z
  .object({
    gesId: optionalUuid("GES inválido."),
    jobRoleId: optionalUuid("Função inválida."),
  })
  .strict();
export type AssignmentPreviewValues = z.output<typeof assignmentPreviewSchema>;

/** Avaliação do médico coordenador em vigor (D5.5): exige ou dispensa, sempre justificada. */
export const riskChangeAssessmentSchema = z
  .object({
    kind: z.enum(["medical_waiver", "medical_required"], {
      error:
        "Informe se a mudança exige o exame (medical_required) ou não (medical_waiver).",
    }),
    justification: z
      .string({ error: "Escreva a justificativa." })
      .trim()
      .min(
        RISK_CHANGE_JUSTIFICATION_MIN,
        `Justificativa: mínimo de ${RISK_CHANGE_JUSTIFICATION_MIN} caracteres.`,
      )
      .max(
        RISK_CHANGE_JUSTIFICATION_MAX,
        `Justificativa: máximo de ${RISK_CHANGE_JUSTIFICATION_MAX} caracteres.`,
      ),
  })
  .strict();
export type RiskChangeAssessmentValues = z.output<typeof riskChangeAssessmentSchema>;

/** Resultado da simulação: diz se os riscos mudam e se o exame será exigido. Nada é gravado. */
export function previewMessage(comparison: RiskComparison): {
  examRequired: boolean | null;
  message: string;
} {
  switch (comparison.outcome) {
    case "changed":
      return {
        examRequired: true,
        message:
          "Os riscos mudam: agende o exame de mudança de riscos antes da data da mudança (NR-7 7.5.10).",
      };
    case "unchanged":
      return {
        examRequired: false,
        message:
          "Os riscos validados não mudam: o exame de mudança de riscos não é exigido pelo sistema.",
      };
    case "company_change":
      return { examRequired: false, message: comparison.reason };
    default:
      return {
        examRequired: null,
        message: `${comparison.reason} A mudança ficará "a avaliar" pelo médico coordenador; na dúvida, agende o exame.`,
      };
  }
}
