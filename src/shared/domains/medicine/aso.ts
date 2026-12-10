import { createHash } from "node:crypto";

import { z } from "zod";

import { dateInSaoPaulo, todayInSaoPaulo } from "@/shared/dates";
import {
  CLINICAL_EXAM_MODALITY_LABELS,
  EXAM_TYPE_LABELS,
  type ClinicalExamModality,
  type ExamAptitude,
  type ExamType,
} from "../pgr/health-exams";
import { stableStringify } from "./pcmso-composition";
import {
  getProcedure,
  OTHER_PROCEDURE_CODE,
  procedureSelectionSchema,
} from "./procedure-catalog";
import {
  RISK_ABSENCE_STATEMENT,
  riskMatchesScope,
  type ApplicableRiskAbsence,
} from "./risk-absence";
import {
  canUseMedicalRisk,
  type MedicalRiskStatus,
  type SourceFreshness,
} from "./risk-sources";
import { isClinicalExamProcedure } from "./exam-rules";

/**
 * ASO (NOB-152, filha da NOB-110): conferência do conteúdo mínimo da NR-7 7.5.19.1 e prévia
 * montada só com o que está cadastrado. Regras:
 * - a conclusão apto/inapto é a registrada do médico examinador; o sistema não conclui nada (MED-01);
 * - o ASO traz apto ou inapto (7.5.19.1 e). "Apto com restrição" não é convertido: exige a
 *   confirmação de apto ou inapto pelo próprio examinador, pela conta vinculada (MED-10, DT-21);
 *   restrição e observações clínicas ficam fora;
 * - riscos só validados de fonte vigente; pendentes bloqueiam; ausência de risco nunca é presumida
 *   (MED-09, DT-12): só a declaração de inexistência do profissional autorizado, na versão vigente
 *   da fonte (NOB-156), leva "inexistência de riscos" ao item c;
 * - só exames da empresa onde foram realizados (MED-07); origem não comprovada bloqueia;
 * - sem assinatura verificável (MED-12) o documento é prévia, nunca ASO emitido;
 * - NOB-110: complementar previsto no plano aprovado e não realizado (ou com resultado pendente)
 *   deixa o ASO PENDENTE (questionário 2026, P3), salvo aproveitamento permitido pela NR-7 ou
 *   dispensa fundamentada do médico examinador/coordenador; exame clínico remoto ou sem
 *   modalidade informada também bloqueia.
 */
// v2 (NOB-156): `risksAbsence` com a declaração de inexistência vigente.
// v4 (NOB-110): referência do logo da empresa (só o caminho no storage), RQE do examinador, modalidade do exame
// clínico, riscos agrupados por categoria (`riskGroups`) e origem de cada complementar. `risks`
// continua plano, como nas versões anteriores. Prévias v1–v3 arquivadas não mudam.
export const ASO_CONTENT_SCHEMA_VERSION = 4;
export const ASO_PREVIEW_NOTICE =
  "PRÉVIA — sem assinatura do médico examinador; não é ASO emitido e não tem validade legal (MED-12).";

// ── Procedimentos realizados (7.5.19.1 d) ────────────────────────────────────

export const PROCEDURE_RESULT_STATUSES = ["available", "pending"] as const;
export type ProcedureResultStatus = (typeof PROCEDURE_RESULT_STATUSES)[number];
export const PROCEDURE_RESULT_STATUS_LABELS: Record<ProcedureResultStatus, string> = {
  available: "Resultado disponível",
  pending: "Resultado pendente",
};
const resultStatusSchema = z.enum(PROCEDURE_RESULT_STATUSES, {
  error: "Situação do resultado inválida.",
});

/** Troca só a situação do resultado do complementar registrado (nunca o resultado clínico). */
export const procedureResultStatusInputSchema = z
  .object({ resultStatus: resultStatusSchema })
  .strict();

export const examProcedureInputSchema = z
  .object({
    code: procedureSelectionSchema.shape.code,
    otherDescription: z
      .string()
      .trim()
      .max(500, "Máximo de 500 caracteres.")
      .transform((v) => (v === "" ? undefined : v))
      .optional(),
    performedAt: z.iso
      .date("Data inválida (use AAAA-MM-DD)")
      .refine((value) => value <= todayInSaoPaulo(), {
        message: "Data de realização não pode ser no futuro",
      }),
    resultStatus: resultStatusSchema.default("available"),
  })
  .strict()
  .superRefine((value, ctx) => {
    const parsed = procedureSelectionSchema.safeParse({
      code: value.code,
      otherDescription: value.otherDescription,
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        if (issue.path[0] === "otherDescription")
          ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
  });
export type ExamProcedureValues = z.output<typeof examProcedureInputSchema>;

export function procedureLabel(code: string, otherDescription: string | null): string {
  if (code === OTHER_PROCEDURE_CODE) return otherDescription ?? "Outro procedimento";
  return getProcedure(code)?.description ?? `Procedimento ${code}`;
}

// ── Riscos aplicáveis ao funcionário (7.5.19.1 c) ────────────────────────────

export type AsoRiskSource = {
  freshness: SourceFreshness;
  superseded: boolean;
  risks: {
    status: MedicalRiskStatus;
    content: {
      exposureGroup: string;
      jobRole?: string;
      description: string;
      agentType: string;
      originGesId?: string;
    };
  }[];
};

const norm = (value: string | null | undefined) =>
  (value ?? "").trim().toLocaleLowerCase("pt-BR");

/**
 * Riscos das fontes vigentes que se aplicam ao GES e à função do funcionário. Fonte interna casa
 * pelo GES de origem; externa, pelo nome do grupo. Função vazia na fonte vale para o grupo todo.
 * Rejeitados não contam; pendentes são contados à parte e bloqueiam o ASO.
 */
export function employeeRisks(
  sources: AsoRiskSource[],
  employee: { gesId: string | null; gesName: string | null; jobRole: string | null },
) {
  const live = sources.filter((source) => !source.superseded);
  const validated: { description: string; agentType: string }[] = [];
  let pending = 0;
  let usableSources = 0;
  for (const source of live) {
    let usable = false;
    for (const risk of source.risks) {
      const c = risk.content;
      if (canUseMedicalRisk(risk.status, source.freshness)) usable = true;
      if (!riskMatchesScope(c, employee)) continue;
      if (risk.status === "pending") pending += 1;
      else if (canUseMedicalRisk(risk.status, source.freshness))
        validated.push({ description: c.description, agentType: c.agentType });
    }
    if (usable) usableSources += 1;
  }
  const seen = new Set<string>();
  const unique = validated.filter((r) => {
    const key = `${r.agentType}\u0000${norm(r.description)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { validated: unique, pending, usableSources };
}

// ── Conferência (checklist 7.5.19.1) ─────────────────────────────────────────

export const ASO_ITEMS = ["a", "b", "c", "d", "e", "f", "g"] as const;
export type AsoItem = (typeof ASO_ITEMS)[number];

export const ASO_ITEM_LABELS: Record<AsoItem, string> = {
  a: "Razão social e CNPJ ou CAEPF da organização",
  b: "Nome completo, CPF e função do empregado",
  c: "Riscos do PGR com controle médico no PCMSO, ou sua inexistência",
  d: "Exames clínico e complementares realizados, com datas",
  e: "Apto ou inapto para a função",
  f: "Médico responsável pelo PCMSO, se houver",
  g: "Data, registro e assinatura do médico examinador",
};

export type AsoReadinessItem = {
  code: string;
  item: AsoItem | "company_of_exam";
  severity: "blocking" | "warning";
  message: string;
  reference: string;
};

export type AsoFacts = {
  exam: {
    examType: ExamType;
    performedAt: string;
    aptitude: ExamAptitude;
    /** `null` = exame anterior ao controle da empresa de origem, sem comprovação. */
    companyId: string | null;
    /** `null` = exame anterior à 0097, sem modalidade informada (nada é presumido). */
    clinicalExamModality: ClinicalExamModality | null;
  };
  /** Confirmação vigente do examinador para "apto com restrição" (conta vinculada). */
  examinerConclusion: {
    conclusion: "fit" | "unfit";
    confirmedAt: string;
  } | null;
  employee: {
    fullName: string;
    cpf: string;
    companyId: string;
    jobRole: string | null;
    gesId: string | null;
    gesName: string | null;
  };
  company: {
    razaoSocial: string;
    cnpj: string | null;
    /**
     * Logo cadastrado (v4): só o caminho no storage. Os bytes não entram no conteúdo nem no hash:
     * a composição não depende do storage; o PDF lê o arquivo ao imprimir.
     */
    logo?: AsoLogoReference | null;
  };
  examiner: {
    name: string;
    profession: string;
    registration: string;
    registrationUf: string | null;
    rqe?: string | null;
  } | null;
  coordinator: { name: string; registration: string; rqe: string | null } | null;
  /**
   * Mais de uma designação de coordenador em vigor na data do exame (só alcançável fora do app).
   * O sistema não escolhe uma delas: a conferência bloqueia até a regularização.
   */
  coordinatorOverlap?: boolean;
  risks: ReturnType<typeof employeeRisks>;
  /** Declaração de inexistência vigente para o GES/função do funcionário (NOB-156), ou `null`. */
  riskAbsence: ApplicableRiskAbsence | null;
  /**
   * Funções (título atual) de declarações vigentes do GES feitas para outra função cadastrada,
   * não a do funcionário (NOB-112): não valem; só explicam o bloqueio. Ausente = nenhuma.
   */
  riskAbsenceUnmatchedJobRoles?: string[];
  /**
   * Títulos de declarações vigentes do GES gravadas antes do vínculo com a função cadastrada e
   * sem correspondência inequívoca: não valem até nova declaração (regularização).
   */
  riskAbsenceLegacyJobRoles?: string[];
  /** Há declaração para a função do funcionário, mas a função não está mais vinculada ao GES. */
  riskAbsenceJobRoleUnlinked?: boolean;
  procedures: {
    procedureCode: string;
    otherDescription: string | null;
    performedAt: string;
    /** Ausente = `available` (registros anteriores à 0097). */
    resultStatus?: ProcedureResultStatus;
  }[];
  /** Exames mantidos no plano aprovado para o grupo/função; `null` sem plano aprovado. */
  plannedProcedures: { procedureCode: string; otherDescription: string | null }[] | null;
  /**
   * Complementares de OUTROS exames do mesmo trabalhador na MESMA empresa (MED-07), candidatos a
   * aproveitamento pela janela da ocasião (`COMPLEMENTARY_REUSE_WINDOWS`).
   */
  priorProcedures?: {
    procedureCode: string;
    otherDescription: string | null;
    performedAt: string;
    resultStatus: ProcedureResultStatus;
    companyId: string;
    /** Exame anterior onde o complementar está registrado e a data desse exame. */
    healthExamId?: string;
    examPerformedAt?: string;
  }[];
  /** Dispensas fundamentadas vigentes (não revogadas) deste exame. */
  waivers?: AsoActiveWaiver[];
};

export type AsoLogoReference = { path: string };

export const ASO_WAIVER_REASON_CATEGORIES = [
  "not_required_on_occasion",
  "normative_exception",
] as const;
export type AsoWaiverReasonCategory = (typeof ASO_WAIVER_REASON_CATEGORIES)[number];
export const ASO_WAIVER_REASON_LABELS: Record<AsoWaiverReasonCategory, string> = {
  not_required_on_occasion: "Não exigido nesta ocasião",
  normative_exception: "Exceção prevista na norma",
};
export const ASO_WAIVER_BASIS_LABELS = {
  examiner: "médico examinador",
  coordinator: "médico responsável pelo PCMSO",
} as const;

export type AsoActiveWaiver = {
  id: string;
  procedureCode: string;
  otherDescription: string | null;
  reasonCategory: AsoWaiverReasonCategory;
  authorBasis: keyof typeof ASO_WAIVER_BASIS_LABELS;
  recordedAt: string;
};

const waiverJustification = z
  .string({ error: "Informe a justificativa." })
  .trim()
  .min(15, "Justifique em pelo menos 15 caracteres.")
  .max(1000, "Máximo de 1.000 caracteres.");

/**
 * Dispensa fundamentada de um complementar previsto (NOB-110): só o médico examinador do exame ou
 * o coordenador do PCMSO em vigor, com motivo e justificativa. Não é dispensa administrativa.
 */
export const procedureWaiverInputSchema = z
  .object({
    code: procedureSelectionSchema.shape.code,
    otherDescription: z
      .string()
      .trim()
      .max(500, "Máximo de 500 caracteres.")
      .transform((v) => (v === "" ? undefined : v))
      .optional(),
    reasonCategory: z.enum(ASO_WAIVER_REASON_CATEGORIES, {
      error: "Escolha o motivo da dispensa.",
    }),
    justification: waiverJustification,
  })
  .strict()
  .superRefine((value, ctx) => {
    const parsed = procedureSelectionSchema.safeParse({
      code: value.code,
      otherDescription: value.otherDescription,
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        if (issue.path[0] === "otherDescription")
          ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
  });
export type ProcedureWaiverValues = z.output<typeof procedureWaiverInputSchema>;

/** Revogação de dispensa: nova linha com justificativa; a dispensa original é preservada. */
export const procedureWaiverRevokeSchema = z
  .object({ justification: waiverJustification })
  .strict();

// ── Aproveitamento de complementares (NR-7) ─────────────────────────────────

/**
 * Janelas em que um complementar de exame ANTERIOR do mesmo trabalhador, na MESMA empresa (MED-07),
 * atende ao previsto no plano, por ocasião. Fora daqui não há aproveitamento: o sistema não inventa
 * janela (a decisão é do médico, pela dispensa fundamentada).
 */
export const COMPLEMENTARY_REUSE_WINDOWS: Partial<
  Record<ExamType, { days: number; source: string }>
> = {
  // NR-7 7.5.17: no admissional, aceitam-se complementares realizados nos 90 dias anteriores, a
  // critério do médico responsável, salvo prazo diferente nos Anexos (texto conferido em
  // docs/planning, questionário final 2026; anexos com prazo próprio não são tratados aqui).
  admissional: { days: 90, source: "NR-7 7.5.17" },
};

function isoDaysBefore(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

const procedureKey = (code: string, otherDescription: string | null | undefined) =>
  `${code}\u0000${norm(otherDescription)}`;

export type PlannedComplementaryState =
  | "performed"
  | "reused"
  | "waived"
  | "result_pending"
  | "missing";

export type PlannedComplementary = {
  procedureCode: string;
  otherDescription: string | null;
  label: string;
  state: PlannedComplementaryState;
  /** Data do complementar que atende ao previsto (realizado ou aproveitado). */
  performedAt: string | null;
  waiver: AsoActiveWaiver | null;
  /**
   * Resultado pendente em complementar de exame ANTERIOR (aproveitamento): é lá que a situação do
   * resultado se corrige. `null` quando o pendente é deste exame ou não há pendência.
   */
  pendingInPreviousExam: { healthExamId: string | null; examPerformedAt: string } | null;
};

/**
 * Complementares previstos para o trabalhador no plano aprovado: itens mantidos do grupo (GES) dele
 * e da função dele (item sem função vale para o grupo). `null` sem plano aprovado.
 */
export function plannedProceduresForEmployee(
  planItems:
    | readonly {
        decision: string | null;
        exposureGroup: string | null;
        jobRole: string | null;
        procedureCode: string;
        otherDescription: string | null;
      }[]
    | null,
  employee: { gesName: string | null; jobRole: string | null },
): { procedureCode: string; otherDescription: string | null }[] | null {
  if (planItems === null) return null;
  return planItems
    .filter(
      (item) =>
        item.decision === "kept" &&
        // Exame clínico do plano (0295) é o próprio exame, não complementar previsto.
        !isClinicalExamProcedure(item.procedureCode) &&
        norm(item.exposureGroup) === norm(employee.gesName) &&
        (!norm(item.jobRole) || norm(item.jobRole) === norm(employee.jobRole)),
    )
    .map((item) => ({
      procedureCode: item.procedureCode,
      otherDescription: item.otherDescription,
    }));
}

/**
 * Complementares previstos ainda não atendidos neste exame (não realizados ou com resultado
 * pendente), para o ASO de clínica externa (NOB-163, P4): pendência clínica liberável.
 */
export function pendingPlannedComplementary(
  planned: PlannedComplementary[] | null,
): { procedureCode: string; label: string; state: "missing" | "result_pending" }[] {
  return (planned ?? [])
    .filter((p) => p.state === "missing" || p.state === "result_pending")
    .map((p) => ({
      procedureCode: p.procedureCode,
      label: p.label,
      state: p.state as "missing" | "result_pending",
    }));
}

/**
 * Situação de cada complementar previsto no plano aprovado para o trabalhador; `null` sem plano.
 * Precedência: realizado neste exame com resultado disponível → aproveitado de exame anterior da
 * mesma empresa, na janela da ocasião, com resultado disponível → dispensa fundamentada vigente →
 * resultado pendente → não realizado.
 */
export function plannedComplementaryStatus(
  facts: Pick<
    AsoFacts,
    "exam" | "procedures" | "plannedProcedures" | "priorProcedures" | "waivers"
  >,
): PlannedComplementary[] | null {
  if (facts.plannedProcedures === null) return null;
  const window = COMPLEMENTARY_REUSE_WINDOWS[facts.exam.examType];
  const from = window ? isoDaysBefore(facts.exam.performedAt, window.days) : null;
  const reusable = (facts.priorProcedures ?? []).filter(
    (p) =>
      from !== null &&
      facts.exam.companyId !== null &&
      p.companyId === facts.exam.companyId &&
      p.performedAt >= from &&
      p.performedAt <= facts.exam.performedAt,
  );
  const seen = new Set<string>();
  const result: PlannedComplementary[] = [];
  for (const planned of facts.plannedProcedures) {
    const key = procedureKey(planned.procedureCode, planned.otherDescription);
    if (seen.has(key)) continue;
    seen.add(key);
    const here = facts.procedures.filter(
      (p) => procedureKey(p.procedureCode, p.otherDescription) === key,
    );
    const prior = reusable.filter(
      (p) => procedureKey(p.procedureCode, p.otherDescription) === key,
    );
    const latest = (rows: { performedAt: string }[]) =>
      rows
        .map((r) => r.performedAt)
        .sort()
        .at(-1) ?? null;
    const done = here.filter((p) => (p.resultStatus ?? "available") === "available");
    const reused = prior.filter((p) => p.resultStatus === "available");
    const waiver =
      (facts.waivers ?? []).find(
        (w) => procedureKey(w.procedureCode, w.otherDescription) === key,
      ) ?? null;
    const base = {
      procedureCode: planned.procedureCode,
      otherDescription: planned.otherDescription,
      label: procedureLabel(planned.procedureCode, planned.otherDescription),
    };
    const none = { waiver: null, pendingInPreviousExam: null };
    if (done.length)
      result.push({ ...base, ...none, state: "performed", performedAt: latest(done) });
    else if (reused.length)
      result.push({ ...base, ...none, state: "reused", performedAt: latest(reused) });
    else if (waiver)
      result.push({
        ...base,
        ...none,
        state: "waived",
        performedAt: null,
        waiver,
      });
    else if (here.length)
      result.push({
        ...base,
        ...none,
        state: "result_pending",
        performedAt: latest(here),
      });
    else if (prior.length) {
      const pending = [...prior]
        .sort((a, b) => a.performedAt.localeCompare(b.performedAt))
        .at(-1)!;
      result.push({
        ...base,
        ...none,
        state: "result_pending",
        performedAt: pending.performedAt,
        pendingInPreviousExam: {
          healthExamId: pending.healthExamId ?? null,
          examPerformedAt: pending.examPerformedAt ?? pending.performedAt,
        },
      });
    } else result.push({ ...base, ...none, state: "missing", performedAt: null });
  }
  return result;
}

/**
 * Pré-requisitos clínicos do ASO (NOB-110): complementares previstos pendentes e exame clínico
 * remoto ou sem modalidade. Além de bloquear a prévia, impedem a confirmação de apto/inapto pelo
 * examinador e o registro do ASO assinado a partir da prévia (fluxo A).
 */
const CLINICAL_PREREQUISITE_CODE =
  /^(planned_not_done_|planned_result_pending_|clinical_exam_)/;

export function asoClinicalPrerequisiteBlocks(items: AsoReadinessItem[]) {
  return items.filter(
    (item) => item.severity === "blocking" && CLINICAL_PREREQUISITE_CODE.test(item.code),
  );
}

/** Mensagem única dos pré-requisitos clínicos pendentes, ou `null` sem pendência. */
export function asoClinicalPrerequisiteMessage(items: AsoReadinessItem[]): string | null {
  const blocks = asoClinicalPrerequisiteBlocks(items);
  return blocks.length
    ? `O ASO está pendente: ${blocks.map((b) => b.message).join(" ")}`
    : null;
}

const REF = "NR-7 7.5.19.1";

export function asoReadiness(facts: AsoFacts): AsoReadinessItem[] {
  const items: AsoReadinessItem[] = [];
  const block = (
    code: string,
    item: AsoReadinessItem["item"],
    message: string,
    reference = REF,
  ) => items.push({ code, item, severity: "blocking", message, reference });
  const warn = (
    code: string,
    item: AsoReadinessItem["item"],
    message: string,
    reference = REF,
  ) => items.push({ code, item, severity: "warning", message, reference });

  if (facts.exam.companyId === null)
    block(
      "exam_company_unverified",
      "company_of_exam",
      "Exame registrado antes do controle da empresa de origem: não está comprovado em qual empresa foi realizado, então não serve ao ASO. O responsável pode confirmar a origem, com justificativa.",
      "MED-07",
    );
  else if (facts.exam.companyId !== facts.employee.companyId)
    block(
      "exam_other_company",
      "company_of_exam",
      "O exame foi realizado em outra empresa e não serve ao ASO da empresa atual do funcionário.",
      "MED-07",
    );

  if (!facts.company.razaoSocial.trim())
    block("company_name", "a", "Empresa sem razão social.");
  if (!facts.company.cnpj?.trim())
    block(
      "company_document",
      "a",
      "Empresa sem CNPJ cadastrado. O CAEPF ainda não é aceito pelo sistema.",
    );

  if (!facts.employee.fullName.trim())
    block("employee_name", "b", "Funcionário sem nome.");
  if (!facts.employee.cpf.trim()) block("employee_cpf", "b", "Funcionário sem CPF.");
  if (!facts.employee.jobRole?.trim())
    block("employee_job_role", "b", "Funcionário sem função cadastrada.");

  if (!facts.employee.gesId)
    block(
      "employee_ges",
      "c",
      "Funcionário sem GES: não há como relacionar os riscos do PGR à função.",
    );
  else if (facts.risks.pending > 0)
    block(
      "risks_pending",
      "c",
      `${facts.risks.pending} risco(s) do grupo do funcionário ainda pendente(s) de validação técnica. O ASO não sai com riscos pendentes.`,
      "MED-09",
    );
  else if (facts.risks.validated.length === 0 && facts.riskAbsence) {
    // Declaração vigente de inexistência (DT-12): o item c traz a inexistência, sem bloqueio.
  } else if (facts.risks.usableSources === 0)
    block(
      "risk_source",
      "c",
      "Nenhuma fonte de riscos vigente com riscos validados para esta empresa.",
      "MED-09",
    );
  else if (facts.risks.validated.length === 0) {
    const quoted = (roles: string[]) => roles.map((r) => `"${r}"`).join(", ");
    const employeeRole = facts.employee.jobRole ? ` ("${facts.employee.jobRole}")` : "";
    const unmatched = facts.riskAbsenceUnmatchedJobRoles ?? [];
    const legacy = facts.riskAbsenceLegacyJobRoles ?? [];
    const hint = [
      facts.riskAbsenceJobRoleUnlinked
        ? ` Há declaração neste GES para a função do funcionário${employeeRole}, mas a função não está mais vinculada a este GES no cadastro: enquanto não estiver, a declaração não vale.`
        : "",
      unmatched.length
        ? ` Há declaração neste GES para a função ${quoted(unmatched)}, que não é a função cadastrada do funcionário${employeeRole}: ela não vale. O profissional autorizado deve declarar escolhendo a função cadastrada do GES.`
        : "",
      legacy.length
        ? ` Há declaração antiga neste GES para a função ${quoted(legacy)}, gravada só como texto e sem vínculo inequívoco com uma função cadastrada: ela não vale para a função do funcionário${employeeRole}. Regularização: o profissional autorizado deve declarar de novo escolhendo a função cadastrada do GES.`
        : "",
    ].join("");
    block(
      "risks_absence_not_declared",
      "c",
      `Nenhum risco validado para o grupo e a função, e não há declaração de inexistência de riscos na versão vigente da fonte. Ausência de cadastro não comprova ausência de risco: só o profissional autorizado pode declarar.${hint}`,
      "MED-09, DT-12",
    );
  }
  if (facts.riskAbsence && facts.risks.validated.length > 0)
    warn(
      "risk_absence_conflict",
      "c",
      "Há declaração de inexistência de riscos para o grupo/função, mas a fonte vigente tem riscos validados. O ASO traz os riscos validados.",
      "DT-12",
    );

  // Exame clínico (NOB-110): o ASO ocupacional exige exame clínico presencial.
  if (facts.exam.clinicalExamModality === null)
    block(
      "clinical_exam_modality_missing",
      "d",
      "O exame não informa se o exame clínico foi presencial ou remoto (exame registrado antes desse controle). O sistema não presume: informe a modalidade em Exames > Editar exame.",
      "NR-7 7.5.19.1 d; CFM Res. 2.323/2022 art. 6º I",
    );
  else if (facts.exam.clinicalExamModality === "remote")
    block(
      "clinical_exam_remote",
      "d",
      "O exame clínico foi registrado como remoto (telemedicina). O ASO ocupacional exige exame clínico presencial: registre o exame clínico presencial para emitir o ASO.",
      "CFM Res. 2.323/2022 art. 6º I; nota técnica ANAMT 2026",
    );

  const planned = plannedComplementaryStatus(facts);
  if (planned === null)
    warn(
      "exam_plan_missing",
      "d",
      "Sem plano de exames aprovado: os exames realizados não podem ser conferidos com o PCMSO.",
      "NOB-150",
    );
  else {
    const reuse = COMPLEMENTARY_REUSE_WINDOWS[facts.exam.examType];
    const codeCount = new Map<string, number>();
    const codeFor = (prefix: string, procedureCode: string) => {
      const n = (codeCount.get(`${prefix}${procedureCode}`) ?? 0) + 1;
      codeCount.set(`${prefix}${procedureCode}`, n);
      return `${prefix}${procedureCode}${n > 1 ? `_${n}` : ""}`;
    };
    for (const p of planned) {
      const name = `${p.procedureCode} ${p.label}`;
      if (p.state === "missing")
        block(
          codeFor("planned_not_done_", p.procedureCode),
          "d",
          `${name}: previsto no plano aprovado e não realizado neste exame. Registre o procedimento em Exames realizados (nesta página) ou peça ao médico examinador a dispensa fundamentada.${
            reuse
              ? ` Complementar feito nesta mesma empresa nos ${reuse.days} dias anteriores também vale (${reuse.source}).`
              : ""
          } O ASO fica pendente até lá.`,
          "NR-7 7.5.19.1 d; questionário 2026 (P3)",
        );
      else if (p.state === "result_pending")
        block(
          codeFor("planned_result_pending_", p.procedureCode),
          "d",
          p.pendingInPreviousExam
            ? `${name}: aproveitado do exame anterior de ${p.pendingInPreviousExam.examPerformedAt} (realizado em ${p.performedAt}), mas com resultado pendente. O ASO fica pendente até o resultado estar disponível: atualize a situação do resultado em Exames realizados no ASO daquele exame (de ${p.pendingInPreviousExam.examPerformedAt}), ou registre o procedimento neste exame.`
            : `${name}: realizado, mas com resultado pendente. O ASO fica pendente até o resultado estar disponível: atualize a situação do resultado em Exames realizados (nesta página).`,
          "NR-7 7.5.19.1 d; questionário 2026 (P3)",
        );
      else if (p.state === "reused")
        warn(
          codeFor("planned_reused_", p.procedureCode),
          "d",
          `${name}: aproveitado de exame anterior nesta empresa, realizado em ${p.performedAt}${reuse ? ` (${reuse.source})` : ""}.`,
          reuse?.source ?? "NR-7",
        );
      else if (p.state === "waived" && p.waiver)
        warn(
          codeFor("planned_waived_", p.procedureCode),
          "d",
          `${name}: dispensa fundamentada registrada pelo ${ASO_WAIVER_BASIS_LABELS[p.waiver.authorBasis]} (${ASO_WAIVER_REASON_LABELS[p.waiver.reasonCategory]}).`,
          "questionário 2026 (P3)",
        );
    }
  }

  if (!facts.examiner)
    block(
      "examiner_missing",
      "e",
      "Médico examinador não informado no exame. Apto ou inapto é conclusão do examinador, não do sistema.",
      "MED-01",
    );
  else {
    if (facts.examiner.profession !== "physician")
      block(
        "examiner_not_physician",
        "g",
        "O examinador do ASO precisa ser médico (CRM).",
      );
    if (!facts.examiner.registrationUf)
      block("examiner_registration", "g", "CRM do médico examinador sem UF.");
  }
  if (facts.exam.aptitude === "fit_with_restrictions" && !facts.examinerConclusion)
    block(
      "aptitude_confirmation_required",
      "e",
      "O exame registra “apto com restrição”, e o ASO precisa de apto ou inapto. O sistema não converte a conclusão: o médico examinador precisa confirmar apto ou inapto pela conta vinculada a ele. A descrição da restrição fica fora do ASO.",
      "NR-7 7.5.19.1 e; MED-01; MED-10; DT-21",
    );

  if (facts.exam.aptitude !== "fit_with_restrictions")
    warn(
      "examiner_conclusion_not_recorded",
      "e",
      "O apto ou inapto da prévia vem do cadastro do exame. Não há conclusão registrada pelo médico examinador no sistema: a prévia não é conclusão médica, e o ASO só vale com a conclusão e a assinatura do examinador.",
      "MED-01; NR-7 7.5.19.1 e",
    );

  if (facts.coordinatorOverlap)
    block(
      "coordinator_overlap",
      "f",
      "Há mais de uma designação de médico responsável pelo PCMSO em vigor na data do exame. O sistema não escolhe uma delas: regularize as designações da empresa antes de gerar o ASO.",
      "NR-7 7.5.19.1 f; NOB-144",
    );
  else if (!facts.coordinator)
    warn(
      "coordinator_missing",
      "f",
      "Sem médico responsável pelo PCMSO designado na data do exame. A NR-7 pede o nome “se houver”; o Dr. Alcides pede o coordenador com RQE no ASO.",
      "NR-7 7.5.19.1 f; MED-01",
    );

  warn(
    "signature_unavailable",
    "g",
    "Não há assinatura verificável do médico examinador no sistema: o documento sai como prévia.",
    "MED-12",
  );
  return items;
}

/** Itens a–g do 7.5.19.1 com o estado da conferência (bloqueio vence aviso). */
export function asoChecklist(items: AsoReadinessItem[]) {
  return ASO_ITEMS.map((item) => {
    const related = items.filter((i) => i.item === item);
    const status = related.some((i) => i.severity === "blocking")
      ? ("missing" as const)
      : related.length
        ? ("warning" as const)
        : ("ok" as const);
    return { item, label: ASO_ITEM_LABELS[item], status };
  });
}

// ── Composição da prévia ─────────────────────────────────────────────────────

/**
 * Grupos de risco do item c (v4). Fatores psicossociais aparecem JUNTO com os ergonômicos
 * ("Ergonômicos e psicossociais"), como pedido no questionário 2026 (P1). Tipo desconhecido vai
 * para "Outros", nunca some.
 */
export const ASO_RISK_GROUPS = [
  { key: "physical", label: "Físicos", agentTypes: ["physical"] },
  { key: "chemical", label: "Químicos", agentTypes: ["chemical"] },
  { key: "biological", label: "Biológicos", agentTypes: ["biological"] },
  {
    key: "ergonomic_psychosocial",
    label: "Ergonômicos e psicossociais",
    agentTypes: ["ergonomic", "psychosocial"],
  },
  {
    key: "accident",
    label: "De acidentes (mecânicos)",
    agentTypes: ["accident", "mechanical"],
  },
] as const;

export type AsoRiskGroup = {
  key: string;
  label: string;
  risks: { description: string; agentType: string }[];
};

export function groupAsoRisks(
  risks: { description: string; agentType: string }[],
): AsoRiskGroup[] {
  const known = new Set<string>(ASO_RISK_GROUPS.flatMap((g) => [...g.agentTypes]));
  const groups: AsoRiskGroup[] = ASO_RISK_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    risks: risks
      .filter((r) => (g.agentTypes as readonly string[]).includes(r.agentType))
      .map((r) => ({ description: r.description, agentType: r.agentType })),
  }));
  groups.push({
    key: "other",
    label: "Outros",
    risks: risks
      .filter((r) => !known.has(r.agentType))
      .map((r) => ({ description: r.description, agentType: r.agentType })),
  });
  return groups.filter((g) => g.risks.length > 0);
}

const CONCLUSION_LABELS = { fit: "Apto para a função", unfit: "Inapto para a função" };

/**
 * De onde vem o apto/inapto da prévia. Só `examiner_account` é ato do médico examinador registrado
 * no sistema; `exam_record` é a aptidão digitada no cadastro do exame (por exemplo, copiada do ASO
 * da clínica) e nunca é apresentada como conclusão do médico.
 */
export type AsoConclusionSource = "examiner_account" | "exam_record";

export const ASO_EXAM_RECORD_CONCLUSION_BASIS =
  "Aptidão informada no cadastro do exame, não registrada pelo médico examinador no sistema. Não é conclusão médica: no ASO definitivo vale a conclusão do examinador no documento assinado por ele (MED-01). O sistema não conclui aptidão.";

/**
 * Apto ou inapto do ASO, com a origem. "Apto com restrição" só com a confirmação do examinador pela
 * conta vinculada (nunca converte: sem confirmação, lança; a conferência bloqueia antes). Apto e
 * inapto do cadastro do exame aparecem como informação do cadastro, nunca como ato do examinador.
 */
function asoConclusion(facts: AsoFacts) {
  if (facts.exam.aptitude === "fit_with_restrictions") {
    const confirmed = facts.examinerConclusion;
    if (!confirmed)
      throw new Error("Apto com restrição exige a confirmação do médico examinador.");
    return {
      result: confirmed.conclusion,
      label: CONCLUSION_LABELS[confirmed.conclusion],
      source: "examiner_account" as AsoConclusionSource,
      basis: `Confirmada pelo médico examinador, pela conta vinculada, em ${dateInSaoPaulo(confirmed.confirmedAt) ?? confirmed.confirmedAt.slice(0, 10)} (MED-01). O registro original do exame é preservado e os detalhes clínicos ficam fora do ASO.`,
    };
  }
  const result = facts.exam.aptitude;
  return {
    result,
    label: `${CONCLUSION_LABELS[result]} (informado no cadastro do exame)`,
    source: "exam_record" as AsoConclusionSource,
    basis: ASO_EXAM_RECORD_CONCLUSION_BASIS,
  };
}

/**
 * Complementares do item d (v4): os deste exame e os aproveitados de exame anterior da mesma
 * empresa para atender ao plano (com a data em que foram feitos). Só indicação e data; nunca
 * resultado, situação do resultado ou justificativa de dispensa.
 */
function asoComplementaryLines(facts: AsoFacts) {
  const own = facts.procedures.map((p) => ({
    procedureCode: p.procedureCode,
    description: procedureLabel(p.procedureCode, p.otherDescription),
    performedAt: p.performedAt,
    origin: "this_exam" as "this_exam" | "previous_exam",
  }));
  const reused = (plannedComplementaryStatus(facts) ?? [])
    .filter((p) => p.state === "reused" && p.performedAt)
    .map((p) => ({
      procedureCode: p.procedureCode,
      description: p.label,
      performedAt: p.performedAt!,
      origin: "previous_exam" as "this_exam" | "previous_exam",
    }));
  return [...own, ...reused].sort(
    (a, b) =>
      a.performedAt.localeCompare(b.performedAt) ||
      a.procedureCode.localeCompare(b.procedureCode),
  );
}

export function composeAso(facts: AsoFacts) {
  const readiness = asoReadiness(facts);
  return {
    schemaVersion: ASO_CONTENT_SCHEMA_VERSION,
    status: "preview" as const,
    notice: ASO_PREVIEW_NOTICE,
    reference: REF,
    examType: { code: facts.exam.examType, label: EXAM_TYPE_LABELS[facts.exam.examType] },
    company: {
      razaoSocial: facts.company.razaoSocial,
      cnpj: facts.company.cnpj ?? "",
      logo: facts.company.logo ?? null,
    },
    employee: {
      fullName: facts.employee.fullName,
      cpf: facts.employee.cpf,
      jobRole: facts.employee.jobRole ?? "",
    },
    risks: facts.risks.validated.map((r) => ({
      description: r.description,
      agentType: r.agentType,
    })),
    riskGroups: groupAsoRisks(facts.risks.validated),
    risksAbsence:
      facts.risks.validated.length === 0 && facts.risks.pending === 0 && facts.riskAbsence
        ? {
            statement: RISK_ABSENCE_STATEMENT,
            source: {
              title: facts.riskAbsence.source.title,
              version: facts.riskAbsence.source.version,
            },
            exposureGroup: facts.riskAbsence.exposureGroup,
            jobRole: facts.riskAbsence.jobRole || null,
            declaredBy: facts.riskAbsence.declaredByName,
            declaredAt: facts.riskAbsence.declaredAt,
          }
        : null,
    procedures: {
      clinical: {
        performedAt: facts.exam.performedAt,
        modality: facts.exam.clinicalExamModality,
        modalityLabel: facts.exam.clinicalExamModality
          ? CLINICAL_EXAM_MODALITY_LABELS[facts.exam.clinicalExamModality]
          : null,
      },
      complementary: asoComplementaryLines(facts),
    },
    conclusion: asoConclusion(facts),
    coordinator: facts.coordinator,
    examiner: {
      name: facts.examiner?.name ?? "",
      registration: facts.examiner?.registration ?? "",
      rqe: facts.examiner?.rqe ?? null,
      examDate: facts.exam.performedAt,
      signature: {
        status: "pending" as const,
        note: "Assinatura do médico examinador pendente: não há mecanismo de assinatura verificável no sistema (MED-12).",
      },
    },
    warnings: readiness
      .filter((i) => i.severity === "warning")
      .map(({ code, message, reference }) => ({ code, message, reference })),
  };
}
export type AsoContent = ReturnType<typeof composeAso>;

export function asoContentHash(content: AsoContent): string {
  return createHash("sha256").update(stableStringify(content)).digest("hex");
}
