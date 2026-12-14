import { createHash } from "node:crypto";

import { z } from "zod";

import { dateInSaoPaulo, formatCivilDate, todayInSaoPaulo } from "@/shared/dates";
import {
  CLINICAL_EXAM_MODALITY_LABELS,
  EXAM_TYPE_LABELS,
  type ClinicalExamModality,
  type ExamAptitude,
  type ExamType,
} from "../pgr/health-exams";
import {
  companyAsoDocument,
  type CompanyRegistrationType,
} from "../pgr/company-registration";
import {
  EXAMINER_CLINICAL_RECORD_MISSING_CODE,
  EXAMINER_CLINICAL_RECORD_REFERENCE,
  EXAMINER_CLINICAL_RECORD_WARNING,
} from "./aso-clinical-record";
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
import { PCMSO_EXEMPT_ASO_NOTE } from "./pcmso-exemption";
import {
  addMonths,
  admissionalTiming,
  admissionalTimingMessage,
} from "./nr7-schedule-rules";
import {
  asoSpecificAptitudeLines,
  missingSpecificAptitudeMessage,
  missingSpecificAptitudes,
  SPECIFIC_ACTIVITY_REFERENCE,
  type SpecificActivityCode,
  type SpecificAptitudeResult,
} from "./specific-aptitudes";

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
// v5 (NOB-110, NR-7 7.5.19.2): aptidões para atividades específicas (`specificAptitudes`: altura,
// espaço confinado, radiação ionizante) registradas pelo examinador, com a referência normativa.
// Prévias v1–v4 arquivadas não mudam (nem o PDF delas).
// v6 (NOB-110, F6c1, NR-7 7.5.19.1 a): a empresa sai com o tipo e o número da inscrição escolhida no
// cadastro (`registrationType` + `registration`: CNPJ ou CAEPF) no lugar de `cnpj`. Prévias v1–v5
// arquivadas não mudam (mesmo hash e mesmo PDF); o leitor do PDF trata cada versão.
export const ASO_CONTENT_SCHEMA_VERSION = 6;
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

/**
 * Interpretação do resultado do complementar (NOB-110/NOB-163, questionário P4): normal ou alterado.
 * É DADO CLÍNICO: só a equipe do escritório e os médicos a veem; nunca vai para o perfil cliente, o
 * conteúdo do ASO ou o PDF. `null` = não informada (registros anteriores à 0101 ou resultado ainda
 * não interpretado). Só existe com resultado disponível.
 */
export const PROCEDURE_RESULT_INTERPRETATIONS = ["normal", "altered"] as const;
export type ProcedureResultInterpretation =
  (typeof PROCEDURE_RESULT_INTERPRETATIONS)[number];
export const PROCEDURE_RESULT_INTERPRETATION_LABELS: Record<
  ProcedureResultInterpretation,
  string
> = {
  normal: "Normal",
  altered: "Alterado",
};
export const PROCEDURE_RESULT_INTERPRETATION_NOT_INFORMED = "Interpretação não informada";
const resultInterpretationSchema = z
  .enum(PROCEDURE_RESULT_INTERPRETATIONS, {
    error: "Interpretação do resultado inválida (normal ou alterado).",
  })
  .nullable();
export const RESULT_INTERPRETATION_NEEDS_AVAILABLE_MESSAGE =
  "A interpretação (normal ou alterado) só é registrada com o resultado disponível.";

/**
 * A interpretação do resultado é dado clínico (NOB-163, revisão 0101): só o médico examinador do
 * exame ou o médico responsável pelo PCMSO em vigor, pela conta vinculada e com identidade
 * verificada, a registra. Owner, equipe e psicólogo não (servidor e gatilho do banco).
 */
export const RESULT_INTERPRETATION_FORBIDDEN_MESSAGE =
  "Só o médico examinador do exame ou o médico responsável pelo PCMSO em vigor, pela conta vinculada e com identidade verificada, registra a interpretação do resultado (normal ou alterado).";

/**
 * Atualiza a situação do resultado e/ou a interpretação (normal/alterado) do complementar
 * registrado; nunca o resultado clínico em si. Pelo menos um dos dois.
 */
export const procedureResultStatusInputSchema = z
  .object({
    resultStatus: resultStatusSchema.optional(),
    resultInterpretation: resultInterpretationSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.resultStatus === undefined && value.resultInterpretation === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["resultStatus"],
        message: "Informe a situação ou a interpretação do resultado.",
      });
    if (value.resultStatus === "pending" && value.resultInterpretation)
      ctx.addIssue({
        code: "custom",
        path: ["resultInterpretation"],
        message: RESULT_INTERPRETATION_NEEDS_AVAILABLE_MESSAGE,
      });
  });
export type ProcedureResultUpdate = z.output<typeof procedureResultStatusInputSchema>;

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
    resultInterpretation: z.preprocess(
      (v) => (v === "" || v === undefined ? null : v),
      resultInterpretationSchema,
    ),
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
    if (value.resultStatus === "pending" && value.resultInterpretation)
      ctx.addIssue({
        code: "custom",
        path: ["resultInterpretation"],
        message: RESULT_INTERPRETATION_NEEDS_AVAILABLE_MESSAGE,
      });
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
    /** Registro do exame anulado (NOB-110, F2a): não serve ao ASO. Fora do conteúdo e do hash. */
    annulled?: boolean;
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
    /** Data de desligamento (referência da exceção do Anexo II 4.1.1), se houver. */
    dismissalDate?: string | null;
    /**
     * NOB-110 (F6a, lacuna 4): data de admissão, só para o aviso do admissional feito depois dela
     * (NR-7 7.5.8 I). Fora do conteúdo do documento e da impressão digital.
     */
    admissionDate?: string | null;
  };
  company: {
    razaoSocial: string;
    cnpj: string | null;
    /** NOB-110 (F6c1): inscrição escolhida (ausente = CNPJ) e o CAEPF, quando houver. */
    registrationType?: CompanyRegistrationType | null;
    caepf?: string | null;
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
   * NOB-110 (F6c1): empresa dispensada do PCMSO hoje (NR-01 1.8.6). Só acrescenta um aviso da
   * conferência (NR-7 7.7.3), fora do conteúdo e do hash do ASO. Ausente = não dispensada.
   */
  pcmsoExempt?: boolean;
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
    /** Normal/alterado (0101); ausente ou `null` = não informada. Nunca vai para o ASO. */
    resultInterpretation?: ProcedureResultInterpretation | null;
  }[];
  /**
   * Exames mantidos no plano aprovado para o grupo/função, com os tipos de exame e os meses do
   * periódico (C2/0100); `null` sem plano aprovado.
   */
  plannedProcedures: PlannedProcedure[] | null;
  /**
   * Complementares de OUTROS exames do mesmo trabalhador na MESMA empresa (MED-07): base do
   * "em dia" do periódico (intervalo do plano) e candidatos ao aproveitamento do admissional
   * (NR-7 7.5.17), que só vale com o aceite explícito do médico responsável pelo PCMSO.
   */
  priorProcedures?: PriorProcedure[];
  /** Dispensas vigentes (não revogadas) deste exame; só as normativas válidas têm efeito. */
  waivers?: AsoActiveWaiver[];
  /** Aceites de aproveitamento vigentes (não revogados) deste exame (NR-7 7.5.17). */
  reuses?: AsoActiveReuse[];
  /**
   * Atividades críticas que o plano aprovado (coordenador, NR-7 7.5.3) declara para o GES/função
   * do trabalhador; `null`/ausente sem plano aprovado. Exigem a aptidão registrada (7.5.19.2).
   */
  requiredSpecificActivities?: SpecificActivityCode[] | null;
  /** Plano com atividade crítica e trabalhador sem GES (só o fluxo B usa; o A bloqueia sem GES). */
  specificActivitiesUnresolved?: boolean;
  /**
   * Aptidões para atividades específicas registradas pelo médico examinador ATUAL do exame (pela
   * conta dele). Ausente = nenhuma. Nunca derivam a aptidão geral.
   */
  specificAptitudes?: { activityCode: string; result: SpecificAptitudeResult }[];
  /**
   * NOB-110 (F2b, NR-7 7.6.1; CEM art. 87): data da primeira nota clínica do médico examinador
   * ATUAL do exame no prontuário (`health_exam_examiner_note_at`); `null` = sem registro. Ausente =
   * não apurado. Só a existência e a data, nunca o conteúdo. Fora do conteúdo e do hash da prévia.
   */
  examinerRecordAt?: string | null;
};

export type PriorProcedure = {
  /** Linha de `health_exam_procedures` (referência do aceite de aproveitamento). */
  id?: string;
  procedureCode: string;
  otherDescription: string | null;
  performedAt: string;
  resultStatus: ProcedureResultStatus;
  resultInterpretation?: ProcedureResultInterpretation | null;
  companyId: string;
  /** Exame anterior onde o complementar está registrado e a data desse exame. */
  healthExamId?: string;
  examPerformedAt?: string;
};

/** Item do plano aprovado que se aplica ao trabalhador (GES e função). */
export type PlannedProcedure = {
  procedureCode: string;
  otherDescription: string | null;
  /** Tipos de exame em que o item é exigido; `null`/vazio = plano anterior ao cronograma (C2). */
  examTypes?: readonly ExamType[] | null;
  /** Intervalo do periódico em meses, quando o item tem o periódico. */
  periodicityMonths?: number | null;
};

export type AsoLogoReference = { path: string };

/**
 * Motivos de dispensa. `not_required_on_occasion` (categoria aberta) existia antes da revisão
 * clínica e só aparece no histórico: não é aceito em nova dispensa e não atende ao previsto. A
 * única categoria aceita é `normative_exception`, com a referência de `NORMATIVE_EXCEPTIONS`.
 */
export const ASO_WAIVER_REASON_CATEGORIES = [
  "not_required_on_occasion",
  "normative_exception",
] as const;
export type AsoWaiverReasonCategory = (typeof ASO_WAIVER_REASON_CATEGORIES)[number];
export const ASO_WAIVER_REASON_LABELS: Record<AsoWaiverReasonCategory, string> = {
  not_required_on_occasion: "Não exigido nesta ocasião (categoria encerrada)",
  normative_exception: "Exceção prevista na NR-7",
};
export const ASO_WAIVER_BASIS_LABELS = {
  examiner: "médico examinador",
  coordinator: "médico responsável pelo PCMSO",
} as const;
export const ASO_WAIVER_WITHOUT_EFFECT_LABEL =
  "dispensa anterior à revisão clínica — sem efeito";

/**
 * Exceções da NR-7 que dispensam um complementar previsto (lista FECHADA; conferida em
 * docs/planning/medicina-ocupacional/finalizacao-medicina-2026-12/04-MATRIZ-NORMATIVA.md). Só o
 * médico responsável pelo PCMSO em vigor registra, citando uma destas referências; o servidor e o
 * banco conferem o tipo de exame, o procedimento e a janela da audiometria anterior. Nova exceção
 * exige nova entrada aqui e no gatilho do banco (migration).
 *
 * NR-7 7.5.15 (exames do Quadro 1 dispensados no admissional, retorno, mudança de riscos e
 * demissional) NÃO está na lista: falta um mapeamento curado e verificado Quadro 1 → Tabela 27, e
 * sem ele a exceção seria uma dispensa aberta (a 04-MATRIZ §73 também registra que o Quadro 2 não
 * tem essa dispensa). PENDENTE: entra quando o mapeamento for curado. Na prática, a 7.5.15 já é
 * coberta pelos tipos de exame do plano: o coordenador não marca "admissional" (etc.) num item do
 * Quadro 1, e o item deixa de ser exigido nessas ocasiões.
 */
export type NormativeException = {
  id: string;
  /** Item da NR-7. */
  item: string;
  description: string;
  examTypes: readonly ExamType[];
  /** Só estes procedimentos (Tabela 27); `null` = qualquer um, salvo `excludedProcedures`. */
  procedures: readonly string[] | null;
  /** Procedimentos que a própria norma exige nessas ocasiões (nunca dispensáveis por esta exceção). */
  excludedProcedures?: readonly string[];
  /**
   * Exige complementar do MESMO procedimento, com resultado disponível, no mesmo trabalhador e na
   * mesma empresa, feito até N dias antes da data de referência (desligamento ou, sem ela, a data
   * do exame).
   */
  priorWithinDays?: number;
  /** Orientação para a justificativa. */
  guidance: string;
};

export const NORMATIVE_EXCEPTIONS: readonly NormativeException[] = [
  {
    id: "nr7_anexo2_4_1_1_audiometria",
    item: "NR-7 Anexo II, 4.1.1",
    description:
      "No demissional, aceita-se audiometria realizada até 120 dias antes do término do contrato.",
    examTypes: ["dismissal"],
    procedures: ["0281"],
    priorWithinDays: 120,
    guidance:
      "Exige audiometria com resultado disponível, deste trabalhador nesta empresa, feita até 120 dias antes do desligamento (ou da data do exame, sem data de desligamento).",
  },
];

export const NORMATIVE_EXCEPTION_IDS = NORMATIVE_EXCEPTIONS.map((e) => e.id) as [
  string,
  ...string[],
];

export const getNormativeException = (id: string | null | undefined) =>
  NORMATIVE_EXCEPTIONS.find((e) => e.id === id) ?? null;

export type AsoActiveWaiver = {
  id: string;
  procedureCode: string;
  otherDescription: string | null;
  reasonCategory: AsoWaiverReasonCategory;
  /** Referência da lista fechada (0101); `null` em dispensa anterior à revisão clínica. */
  normativeRef?: string | null;
  authorBasis: keyof typeof ASO_WAIVER_BASIS_LABELS;
  recordedAt: string;
};

/** Aceite vigente de aproveitamento de complementar anterior (NR-7 7.5.17). */
export type AsoActiveReuse = {
  id: string;
  procedureCode: string;
  otherDescription: string | null;
  /** Linha de `health_exam_procedures` aproveitada (outro exame do mesmo trabalhador/empresa). */
  sourceProcedureId: string;
  authorMedicoId: string;
  recordedAt: string;
};

const waiverJustification = z
  .string({ error: "Informe a justificativa." })
  .trim()
  .min(15, "Justifique em pelo menos 15 caracteres.")
  .max(1000, "Máximo de 1.000 caracteres.");

const procedureCodeFields = {
  code: procedureSelectionSchema.shape.code,
  otherDescription: z
    .string()
    .trim()
    .max(500, "Máximo de 500 caracteres.")
    .transform((v) => (v === "" ? undefined : v))
    .optional(),
};

function refineProcedureSelection(
  value: { code: string; otherDescription?: string },
  ctx: z.RefinementCtx,
) {
  const parsed = procedureSelectionSchema.safeParse({
    code: value.code,
    otherDescription: value.otherDescription,
  });
  if (!parsed.success)
    for (const issue of parsed.error.issues)
      if (issue.path[0] === "otherDescription")
        ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
}

/**
 * Dispensa de um complementar previsto por EXCEÇÃO DA NR-7 (questionário 2026, P3; NR-7 7.5.4 d):
 * só o médico responsável pelo PCMSO em vigor, citando uma referência de `NORMATIVE_EXCEPTIONS`,
 * com justificativa. O examinador segue o PCMSO e não dispensa. Não é dispensa administrativa.
 */
export const procedureWaiverInputSchema = z
  .object({
    ...procedureCodeFields,
    reasonCategory: z.literal("normative_exception", {
      error:
        "A dispensa só é aceita por exceção prevista na NR-7 (a categoria “não exigido nesta ocasião” foi encerrada na revisão clínica).",
    }),
    normativeRef: z.enum(NORMATIVE_EXCEPTION_IDS, {
      error: "Escolha a exceção da NR-7 que fundamenta a dispensa.",
    }),
    justification: waiverJustification,
  })
  .strict()
  .superRefine(refineProcedureSelection);
export type ProcedureWaiverValues = z.output<typeof procedureWaiverInputSchema>;

/** Revogação de dispensa: nova linha com justificativa; a dispensa original é preservada. */
export const procedureWaiverRevokeSchema = z
  .object({ justification: waiverJustification })
  .strict();

/**
 * A exceção normativa vale para este exame e procedimento? `null` = vale; senão, o motivo. Pura:
 * usada no registro (servidor) e na leitura (a dispensa só tem efeito enquanto continuar valendo).
 */
export function normativeExceptionProblem(
  ref: string | null | undefined,
  context: {
    examType: ExamType;
    examPerformedAt: string;
    procedureCode: string;
    otherDescription: string | null;
    /** Data de desligamento do trabalhador (referência do Anexo II 4.1.1), se houver. */
    dismissalDate?: string | null;
    priorProcedures?: readonly PriorProcedure[];
    companyId: string | null;
  },
): string | null {
  const entry = getNormativeException(ref);
  if (!entry) return "Referência normativa fora da lista fechada de exceções da NR-7.";
  if (!entry.examTypes.includes(context.examType))
    return `${entry.item} não se aplica ao exame ${EXAM_TYPE_LABELS[context.examType]}.`;
  if (entry.procedures && !entry.procedures.includes(context.procedureCode))
    return `${entry.item} não se aplica ao procedimento ${context.procedureCode}.`;
  if (entry.excludedProcedures?.includes(context.procedureCode))
    return `${entry.item} não dispensa o procedimento ${context.procedureCode}: a NR-7 o exige nesta ocasião.`;
  if (entry.priorWithinDays) {
    const reference =
      context.dismissalDate && context.dismissalDate < context.examPerformedAt
        ? context.dismissalDate
        : context.examPerformedAt;
    const from = isoDaysBefore(reference, entry.priorWithinDays);
    const key = procedureKey(context.procedureCode, context.otherDescription);
    const found = (context.priorProcedures ?? []).some(
      (p) =>
        context.companyId !== null &&
        p.companyId === context.companyId &&
        procedureKey(p.procedureCode, p.otherDescription) === key &&
        p.resultStatus === "available" &&
        p.performedAt >= from &&
        p.performedAt <= context.examPerformedAt,
    );
    if (!found)
      return `${entry.item}: não há ${procedureLabel(context.procedureCode, context.otherDescription)} com resultado disponível deste trabalhador nesta empresa feita até ${entry.priorWithinDays} dias antes de ${formatCivilDate(reference, "br")}.`;
  }
  return null;
}

/** A dispensa vigente tem efeito? Só a normativa, do coordenador, com referência que vale. */
export function waiverIsEffective(
  waiver: AsoActiveWaiver,
  context: Parameters<typeof normativeExceptionProblem>[1],
): boolean {
  return (
    waiver.reasonCategory === "normative_exception" &&
    waiver.authorBasis === "coordinator" &&
    !!waiver.normativeRef &&
    normativeExceptionProblem(waiver.normativeRef, context) === null
  );
}

// ── Aproveitamento de complementares no admissional (NR-7 7.5.17) ────────────

/**
 * Janela do aproveitamento, por ocasião. É só CANDIDATO: o complementar anterior só atende ao
 * previsto com o aceite explícito do médico responsável pelo PCMSO em vigor ("a critério do médico
 * responsável", NR-7 7.5.17). Nunca é automático. "Mesma empresa" é decisão do produto (MED-07),
 * não da NR-7.
 */
export const COMPLEMENTARY_REUSE_WINDOWS: Partial<
  Record<ExamType, { days: number; source: string }>
> = {
  // NR-7 7.5.17: no admissional, a critério do médico responsável, complementares realizados nos
  // 90 dias anteriores, salvo prazo diferente nos Anexos (anexos com prazo próprio não são
  // tratados aqui).
  admissional: { days: 90, source: "NR-7 7.5.17" },
};
export const REUSE_SAME_COMPANY_SOURCE = "MED-07 (decisão do produto)";
export const REUSE_CANDIDATE_LABEL =
  "disponível para aproveitamento — requer aceite do médico responsável";

/** Aceite do aproveitamento: complementar anterior (linha) e justificativa (≥ 15 caracteres). */
export const procedureReuseInputSchema = z
  .object({
    sourceProcedureId: z.uuid({ error: "Escolha o complementar anterior a aproveitar." }),
    justification: waiverJustification,
  })
  .strict();
export type ProcedureReuseValues = z.output<typeof procedureReuseInputSchema>;
export const procedureReuseRevokeSchema = procedureWaiverRevokeSchema;

function isoDaysBefore(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * O complementar anterior pode ser aproveitado neste exame? `null` = pode; senão, o motivo. Pura;
 * a mesma regra está na policy de inclusão de `aso_procedure_reuses` (0101).
 */
export function reuseCandidateProblem(
  exam: { examType: ExamType; performedAt: string; companyId: string | null },
  source: PriorProcedure,
): string | null {
  const window = COMPLEMENTARY_REUSE_WINDOWS[exam.examType];
  if (!window)
    return `Aproveitamento de complementar anterior só existe no admissional (${COMPLEMENTARY_REUSE_WINDOWS.admissional!.source}).`;
  if (exam.companyId === null || source.companyId !== exam.companyId)
    return `O complementar foi feito em outra empresa: exames de uma empresa não são aproveitados por outra (${REUSE_SAME_COMPANY_SOURCE}).`;
  if (source.resultStatus !== "available")
    return "O complementar anterior está com resultado pendente: só resultado disponível é aproveitado.";
  const from = isoDaysBefore(exam.performedAt, window.days);
  if (source.performedAt < from || source.performedAt > exam.performedAt)
    return `O complementar anterior foi feito em ${formatCivilDate(source.performedAt, "br")}, fora dos ${window.days} dias anteriores ao exame (${window.source}).`;
  return null;
}

const procedureKey = (code: string, otherDescription: string | null | undefined) =>
  `${code}\u0000${norm(otherDescription)}`;

export type PlannedComplementaryState =
  | "performed"
  | "reused"
  | "up_to_date"
  | "waived"
  | "result_pending"
  | "missing";

export type ReuseCandidate = {
  sourceProcedureId: string;
  healthExamId: string | null;
  performedAt: string;
};

export type PlannedComplementary = {
  procedureCode: string;
  otherDescription: string | null;
  label: string;
  state: PlannedComplementaryState;
  /** Data do complementar que atende ao previsto (realizado, aproveitado ou em dia). */
  performedAt: string | null;
  waiver: AsoActiveWaiver | null;
  /** Aceite de aproveitamento que atende ao previsto (só em `reused`). */
  reuse: AsoActiveReuse | null;
  /**
   * Resultado pendente em complementar de exame ANTERIOR (aproveitamento aceito): é lá que a
   * situação do resultado se corrige. `null` quando o pendente é deste exame ou não há pendência.
   */
  pendingInPreviousExam: { healthExamId: string | null; examPerformedAt: string } | null;
  /**
   * Complementares anteriores que PODEM ser aproveitados (admissional, NR-7 7.5.17): só com o
   * aceite do médico responsável pelo PCMSO. Vazio quando já atendido ou sem candidato.
   */
  reuseCandidates: ReuseCandidate[];
  /** Plano sem os tipos de exame do item (anterior ao cronograma): exigido em todo exame. */
  typesUndefined: boolean;
  /** `up_to_date`: intervalo do periódico (meses) e o próximo vencimento. */
  periodicity: { months: number; nextDueOn: string } | null;
};

/**
 * Complementares do plano aprovado que se aplicam ao trabalhador: itens mantidos do grupo (GES)
 * dele e da função dele (item sem função vale para o grupo), com os tipos de exame e os meses.
 * `null` sem plano aprovado. Em que exame cada um é exigido decide `plannedComplementaryStatus`.
 */
export function plannedProceduresForEmployee(
  planItems:
    | readonly {
        decision: string | null;
        exposureGroup: string | null;
        jobRole: string | null;
        procedureCode: string;
        otherDescription: string | null;
        examTypes?: readonly string[] | null;
        periodicityMonths?: number | null;
      }[]
    | null,
  employee: { gesName: string | null; jobRole: string | null },
): PlannedProcedure[] | null {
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
      examTypes: (item.examTypes as readonly ExamType[] | null | undefined) ?? null,
      periodicityMonths: item.periodicityMonths ?? null,
    }));
}

/**
 * Complementares previstos ainda não atendidos neste exame (não realizados ou com resultado
 * pendente). No ASO de clínica externa (NOB-163, P4) são BLOQUEIO de registro (422): o ASO fica
 * pendente até o exame ser realizado (questionário 2026, P3), não é pendência liberável.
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
 * Complementares a conferir antes do ASO de clínica externa (NOB-110/NOB-163, revisão 0101): os
 * previstos não atendidos (`pendingPlannedComplementary`) mais QUALQUER complementar deste exame,
 * ou aproveitado com aceite, com resultado PENDENTE — previsto ou não. Resultado pendente nunca
 * sustenta um ASO efetivo; o banco confere a mesma parte com `aso_exam_has_pending_result` (0101).
 * O "previsto não registrado" depende do plano aprovado e é conferido só no app (a exclusão do
 * complementar depois do ASO assinado é barrada no app e no banco).
 */
export function pendingComplementaryForExternalAso(
  facts: Pick<AsoFacts, "procedures" | "priorProcedures" | "reuses">,
  planned: PlannedComplementary[] | null,
): { procedureCode: string; label: string; state: "missing" | "result_pending" }[] {
  const out = pendingPlannedComplementary(planned);
  const seen = new Set(out.map((p) => `${p.procedureCode}|${p.label}`));
  const reusedIds = new Set((facts.reuses ?? []).map((r) => r.sourceProcedureId));
  const rows = [
    ...facts.procedures,
    ...(facts.priorProcedures ?? []).filter((p) => p.id && reusedIds.has(p.id)),
  ].filter((p) => p.resultStatus === "pending");
  for (const p of rows) {
    const label = procedureLabel(p.procedureCode, p.otherDescription);
    const key = `${p.procedureCode}|${label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ procedureCode: p.procedureCode, label, state: "result_pending" });
  }
  return out;
}

/** Exclusão de complementar barrada (servidor e gatilho `health_exam_procedures_delete_guard`). */
export const PROCEDURE_DELETE_SIGNED_MESSAGE =
  "O exame já tem ASO assinado: o complementar registrado não é excluído (o histórico do ASO é preservado). Corrija pela situação do resultado ou pela substituição do ASO.";
export const PROCEDURE_DELETE_REUSE_SOURCE_MESSAGE =
  "Este complementar está aproveitado (aceite vigente) em outro exame: não é excluído enquanto o aceite valer. Peça ao médico responsável pelo PCMSO a revogação do aproveitamento.";

/**
 * Complementares deste exame (e os aproveitados com aceite) com resultado disponível cuja
 * interpretação é ALTERADA ou NÃO INFORMADA: a única pendência clínica liberável do ASO de clínica
 * externa (NOB-163, P4). Conservador: só a interpretação "normal", registrada por médico (examinador
 * do exame ou coordenador em vigor — servidor e gatilho), dispensa a revisão do coordenador. Mesma
 * regra da função `aso_exam_needs_clinical_review` do banco (0101). Dado clínico: só para a
 * conferência interna, nunca para o ASO, o PDF ou o perfil cliente.
 */
export function alteredComplementary(
  facts: Pick<AsoFacts, "procedures" | "priorProcedures" | "reuses">,
): { procedureCode: string; label: string; reason: "altered" | "not_informed" }[] {
  const reusedIds = new Set((facts.reuses ?? []).map((r) => r.sourceProcedureId));
  const rows = [
    ...facts.procedures,
    ...(facts.priorProcedures ?? []).filter((p) => p.id && reusedIds.has(p.id)),
  ].filter(
    (p) =>
      (p.resultStatus ?? "available") === "available" &&
      p.resultInterpretation !== "normal",
  );
  const byKey = new Map<
    string,
    { procedureCode: string; label: string; reason: "altered" | "not_informed" }
  >();
  for (const p of rows) {
    const key = procedureKey(p.procedureCode, p.otherDescription);
    const reason = p.resultInterpretation === "altered" ? "altered" : "not_informed";
    const seen = byKey.get(key);
    if (!seen || (seen.reason === "not_informed" && reason === "altered"))
      byKey.set(key, {
        procedureCode: p.procedureCode,
        label: procedureLabel(p.procedureCode, p.otherDescription),
        reason,
      });
  }
  return [...byKey.values()];
}

type MergedPlanned = {
  procedureCode: string;
  otherDescription: string | null;
  /** Exigido neste tipo de exame (ou tipos indefinidos: exigido, conservador). */
  required: boolean;
  typesUndefined: boolean;
  /** Menor intervalo do periódico entre os itens que o exigem. */
  periodicMonths: number | null;
};

/** Junta itens do mesmo procedimento (grupo e grupo+função): basta um exigir. */
function mergePlanned(planned: readonly PlannedProcedure[], examType: ExamType) {
  const byKey = new Map<string, MergedPlanned>();
  for (const item of planned) {
    const key = procedureKey(item.procedureCode, item.otherDescription);
    const typesUndefined = !item.examTypes?.length;
    const requires = typesUndefined || item.examTypes!.includes(examType);
    const months =
      !typesUndefined && item.examTypes!.includes("periodic")
        ? (item.periodicityMonths ?? null)
        : null;
    const entry = byKey.get(key) ?? {
      procedureCode: item.procedureCode,
      otherDescription: item.otherDescription,
      required: false,
      typesUndefined: false,
      periodicMonths: null,
    };
    if (requires) entry.required = true;
    if (typesUndefined) entry.typesUndefined = true;
    if (months !== null)
      entry.periodicMonths =
        entry.periodicMonths === null ? months : Math.min(entry.periodicMonths, months);
    byKey.set(key, entry);
  }
  // Item legado sem tipos cobre o mesmo procedimento: continua "sempre exigido" — os meses de um
  // item tipado não o tornam "em dia" (conservador até o coordenador definir os tipos).
  for (const entry of byKey.values())
    if (entry.typesUndefined) entry.periodicMonths = null;
  return [...byKey.values()];
}

/**
 * Situação de cada complementar EXIGIDO neste exame pelo plano aprovado; `null` sem plano.
 *
 * Exigência: o item vale para o tipo deste exame (`examTypes`, C2). Item sem tipos (plano anterior
 * ao cronograma) é exigido em todo exame (conservador), com aviso ao coordenador. No periódico, o
 * item com resultado disponível anterior do mesmo procedimento, na mesma empresa, dentro do
 * intervalo do plano está EM DIA (derivado do plano, não é dispensa).
 *
 * Precedência: realizado neste exame (resultado disponível) → resultado pendente neste exame
 * (sempre bloqueia) → aproveitado com aceite do médico responsável (admissional) → em dia
 * (periódico) → dispensa normativa com efeito → não realizado.
 */
export function plannedComplementaryStatus(
  facts: Pick<
    AsoFacts,
    "exam" | "procedures" | "plannedProcedures" | "priorProcedures" | "waivers" | "reuses"
  > & { employee?: { dismissalDate?: string | null } },
): PlannedComplementary[] | null {
  if (facts.plannedProcedures === null) return null;
  const exam = facts.exam;
  const sameCompanyPrior = (facts.priorProcedures ?? []).filter(
    (p) =>
      exam.companyId !== null &&
      p.companyId === exam.companyId &&
      p.performedAt <= exam.performedAt,
  );
  const latest = (rows: { performedAt: string }[]) =>
    rows
      .map((r) => r.performedAt)
      .sort()
      .at(-1) ?? null;
  const result: PlannedComplementary[] = [];
  for (const planned of mergePlanned(facts.plannedProcedures, exam.examType)) {
    if (!planned.required) continue;
    const key = procedureKey(planned.procedureCode, planned.otherDescription);
    const matches = (p: { procedureCode: string; otherDescription: string | null }) =>
      procedureKey(p.procedureCode, p.otherDescription) === key;
    const here = facts.procedures.filter(matches);
    const prior = sameCompanyPrior.filter(matches);
    const done = here.filter((p) => (p.resultStatus ?? "available") === "available");
    const herePending = here.filter((p) => (p.resultStatus ?? "available") === "pending");
    const reuse =
      (facts.reuses ?? []).find(
        (r) => matches(r) && prior.some((p) => p.id === r.sourceProcedureId),
      ) ?? null;
    const reuseSource = reuse
      ? prior.find((p) => p.id === reuse.sourceProcedureId)!
      : null;
    const reuseOk = reuseSource
      ? reuseCandidateProblem(exam, reuseSource) === null
      : false;
    const waiverContext = {
      examType: exam.examType,
      examPerformedAt: exam.performedAt,
      procedureCode: planned.procedureCode,
      otherDescription: planned.otherDescription,
      dismissalDate: facts.employee?.dismissalDate ?? null,
      priorProcedures: facts.priorProcedures,
      companyId: exam.companyId,
    };
    const waiver =
      (facts.waivers ?? []).find(
        (w) => matches(w) && waiverIsEffective(w, waiverContext),
      ) ?? null;
    const lastAvailable = latest(prior.filter((p) => p.resultStatus === "available"));
    const nextDueOn =
      exam.examType === "periodic" && planned.periodicMonths && lastAvailable
        ? addMonths(lastAvailable, planned.periodicMonths)
        : null;
    const candidates =
      COMPLEMENTARY_REUSE_WINDOWS[exam.examType] && !done.length && !reuseOk
        ? prior
            .filter((p) => p.id && reuseCandidateProblem(exam, p) === null)
            .sort((a, b) => b.performedAt.localeCompare(a.performedAt))
            .map((p) => ({
              sourceProcedureId: p.id!,
              healthExamId: p.healthExamId ?? null,
              performedAt: p.performedAt,
            }))
        : [];
    const base = {
      procedureCode: planned.procedureCode,
      otherDescription: planned.otherDescription,
      label: procedureLabel(planned.procedureCode, planned.otherDescription),
      waiver: null,
      reuse: null,
      pendingInPreviousExam: null,
      reuseCandidates: [] as ReuseCandidate[],
      typesUndefined: planned.typesUndefined,
      periodicity: null,
    };
    if (done.length)
      result.push({ ...base, state: "performed", performedAt: latest(done) });
    else if (herePending.length)
      result.push({
        ...base,
        state: "result_pending",
        performedAt: latest(herePending),
        reuseCandidates: candidates,
      });
    else if (reuse && reuseOk)
      result.push({
        ...base,
        state: "reused",
        performedAt: reuseSource!.performedAt,
        reuse,
      });
    else if (reuse && reuseSource && reuseSource.resultStatus === "pending")
      result.push({
        ...base,
        state: "result_pending",
        performedAt: reuseSource.performedAt,
        reuse,
        pendingInPreviousExam: {
          healthExamId: reuseSource.healthExamId ?? null,
          examPerformedAt: reuseSource.examPerformedAt ?? reuseSource.performedAt,
        },
      });
    else if (nextDueOn && exam.performedAt < nextDueOn)
      result.push({
        ...base,
        state: "up_to_date",
        performedAt: lastAvailable,
        periodicity: { months: planned.periodicMonths!, nextDueOn },
      });
    else if (waiver) result.push({ ...base, state: "waived", performedAt: null, waiver });
    else
      result.push({
        ...base,
        state: "missing",
        performedAt: null,
        reuseCandidates: candidates,
      });
  }
  return result;
}

/**
 * Pré-requisitos clínicos do ASO (NOB-110): complementares previstos pendentes e exame clínico
 * remoto ou sem modalidade. Além de bloquear a prévia, impedem a confirmação de apto/inapto pelo
 * examinador e o registro do ASO assinado a partir da prévia (fluxo A).
 */
const CLINICAL_PREREQUISITE_CODE =
  /^(planned_not_done_|planned_result_pending_|result_pending_|clinical_exam_|specific_aptitude_missing_)/;

/**
 * NOB-110 (auditoria C-02, decisão de produto, alinhada à resposta do médico do PCMSO: "o ASO fica
 * pendente até o exame ser realizado"): QUALQUER complementar registrado no atendimento — previsto
 * no plano ou não, com ou sem plano aprovado — ou aproveitado com aceite vigente, com resultado
 * PENDENTE, deixa o ASO pendente (prévia, conferência, confirmação do examinador, registro, entrega
 * e S-2220). Não é uma obrigação normativa universal: é a regra do produto. O complementar
 * registrado por engano sai pelo fluxo formal que já existe (exclusão, permitida antes de qualquer
 * ASO assinado); dispensa só por exceção normativa da lista fechada — não há dispensa genérica.
 * Mesma regra da função `aso_exam_has_pending_result` do banco.
 */
export function registeredPendingComplementary(
  facts: Pick<AsoFacts, "procedures" | "priorProcedures" | "reuses">,
): {
  procedureCode: string;
  otherDescription: string | null;
  label: string;
  /** Exame anterior de onde o complementar foi aproveitado (é lá que o resultado se corrige). */
  previousExam: { healthExamId: string | null; examPerformedAt: string } | null;
}[] {
  const reusedIds = new Set((facts.reuses ?? []).map((r) => r.sourceProcedureId));
  const rows = [
    ...facts.procedures.map((p) => ({ ...p, previousExam: null })),
    ...(facts.priorProcedures ?? [])
      .filter((p) => p.id && reusedIds.has(p.id))
      .map((p) => ({
        ...p,
        previousExam: {
          healthExamId: p.healthExamId ?? null,
          examPerformedAt: p.examPerformedAt ?? p.performedAt,
        },
      })),
  ].filter((p) => (p.resultStatus ?? "available") === "pending");
  const byKey = new Map<
    string,
    ReturnType<typeof registeredPendingComplementary>[number]
  >();
  for (const p of rows) {
    const key = procedureKey(p.procedureCode, p.otherDescription);
    if (!byKey.has(key))
      byKey.set(key, {
        procedureCode: p.procedureCode,
        otherDescription: p.otherDescription,
        label: procedureLabel(p.procedureCode, p.otherDescription),
        previousExam: p.previousExam,
      });
  }
  return [...byKey.values()];
}

/** Resultado pendente registrado no exame (ou no aproveitado) deixa o ASO pendente (C-02). */
export const ASO_RESULT_PENDING_MESSAGE =
  "O ASO está pendente: há complementar registrado neste exame (ou aproveitado de exame anterior) com resultado pendente. Atualize a situação do resultado para disponível; se o registro foi feito por engano, exclua-o antes da assinatura do ASO.";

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

/** Aviso da conferência (F6c1, lacuna 1): empresa dispensada do PCMSO (NR-7 7.7.3). */
export const PCMSO_EXEMPT_ASO_CODE = "pcmso_exempt";

/** Aviso da conferência (F6a, lacuna 4): admissional feito depois da data de admissão. */
export const ADMISSIONAL_AFTER_ADMISSION_CODE = "admissional_after_admission";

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

  if (facts.exam.annulled)
    block(
      "exam_annulled",
      "company_of_exam",
      "O registro deste exame foi anulado: ele continua no prontuário, mas não serve ao ASO.",
      "NR-7 7.6.1",
    );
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
  // NOB-110 (F6c1): CNPJ ou CAEPF, o escolhido no cadastro (7.5.19.1 a). Sem o número do tipo
  // escolhido, bloqueia (o outro número, se houver, não substitui a escolha).
  const companyDocument = companyAsoDocument(facts.company);
  if (!companyDocument.ok) block("company_document", "a", companyDocument.message);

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
    const examLabel = EXAM_TYPE_LABELS[facts.exam.examType];
    const br = (iso: string | null) => formatCivilDate(iso, "br");
    const codeCount = new Map<string, number>();
    const codeFor = (prefix: string, procedureCode: string) => {
      const n = (codeCount.get(`${prefix}${procedureCode}`) ?? 0) + 1;
      codeCount.set(`${prefix}${procedureCode}`, n);
      return `${prefix}${procedureCode}${n > 1 ? `_${n}` : ""}`;
    };
    const candidatesText = (p: PlannedComplementary) =>
      p.reuseCandidates.length && reuse
        ? ` Há complementar anterior ${REUSE_CANDIDATE_LABEL} pelo PCMSO (realizado em ${p.reuseCandidates
            .map((c) => br(c.performedAt))
            .join(
              ", ",
            )}; janela de ${reuse.days} dias: ${reuse.source}; mesma empresa: ${REUSE_SAME_COMPANY_SOURCE}).`
        : "";
    for (const p of planned) {
      const name = `${p.procedureCode} ${p.label}`;
      if (p.typesUndefined)
        warn(
          codeFor("plan_item_types_undefined_", p.procedureCode),
          "d",
          `${name}: o plano aprovado não define em quais tipos de exame este complementar é exigido (plano anterior ao cronograma por tipo). Por segurança, ele é exigido em todo exame até o médico responsável pelo PCMSO definir os tipos em nova versão do plano.`,
          "NR-7 7.5.4 b; questionário 2026 (P2)",
        );
      if (p.state === "missing")
        block(
          codeFor("planned_not_done_", p.procedureCode),
          "d",
          `${name}: previsto no plano aprovado para o exame ${examLabel} e não realizado neste exame. Registre o procedimento em Exames realizados (nesta página).${candidatesText(p)} Dispensa só por exceção prevista na NR-7, registrada pelo médico responsável pelo PCMSO. O ASO fica pendente até lá.`,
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
          `${name}: aproveitado de exame anterior nesta empresa, realizado em ${p.performedAt}, com aceite do médico responsável pelo PCMSO (${reuse?.source ?? "NR-7 7.5.17"}; mesma empresa: ${REUSE_SAME_COMPANY_SOURCE}).`,
          reuse?.source ?? "NR-7 7.5.17",
        );
      else if (p.state === "up_to_date" && p.periodicity)
        warn(
          codeFor("planned_up_to_date_", p.procedureCode),
          "d",
          `${name}: em dia (realizado em ${br(p.performedAt)}); o plano aprovado prevê o periódico a cada ${p.periodicity.months} meses, próximo em ${br(p.periodicity.nextDueOn)}.`,
          "NR-7 7.5.8; plano aprovado",
        );
      else if (p.state === "waived" && p.waiver) {
        const entry = getNormativeException(p.waiver.normativeRef);
        warn(
          codeFor("planned_waived_", p.procedureCode),
          "d",
          `${name}: dispensado pelo ${ASO_WAIVER_BASIS_LABELS[p.waiver.authorBasis]} por exceção prevista na norma${entry ? ` (${entry.item}: ${entry.description})` : ""}.`,
          entry?.item ?? "questionário 2026 (P3)",
        );
      }
    }
  }

  // NOB-110 (auditoria C-02): resultado pendente fora do plano aprovado (ou sem plano) também deixa
  // o ASO pendente. O previsto pendente já bloqueou acima, com a mensagem do plano.
  const plannedPending = new Set(
    (planned ?? [])
      .filter((p) => p.state === "result_pending")
      .map((p) => procedureKey(p.procedureCode, p.otherDescription)),
  );
  const pendingCount = new Map<string, number>();
  for (const p of registeredPendingComplementary(facts)) {
    if (plannedPending.has(procedureKey(p.procedureCode, p.otherDescription))) continue;
    const n = (pendingCount.get(p.procedureCode) ?? 0) + 1;
    pendingCount.set(p.procedureCode, n);
    const name = `${p.procedureCode} ${p.label}`;
    block(
      `result_pending_${p.procedureCode}${n > 1 ? `_${n}` : ""}`,
      "d",
      p.previousExam
        ? `${name}: aproveitado do exame anterior de ${p.previousExam.examPerformedAt}, mas com resultado pendente. O ASO fica pendente até o resultado estar disponível: atualize a situação do resultado em Exames realizados no ASO daquele exame.`
        : `${name}: registrado neste atendimento com resultado pendente${planned === null ? " (sem plano de exames aprovado)" : " (fora do plano aprovado)"}. O ASO fica pendente até o resultado estar disponível: atualize a situação do resultado em Exames realizados (nesta página). Se o registro foi feito por engano, exclua-o antes da assinatura do ASO.`,
      "NR-7 7.5.19.1 d; decisão de produto (o ASO fica pendente até o exame ser realizado)",
    );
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
  // NR-7 7.5.19.2: atividade crítica do plano aprovado exige a aptidão registrada pelo examinador.
  // A aptidão geral continua a do examinador: nada é derivado das específicas.
  for (const activity of missingSpecificAptitudes(
    facts.requiredSpecificActivities,
    facts.specificAptitudes,
  ))
    block(
      `specific_aptitude_missing_${activity.code}`,
      "e",
      missingSpecificAptitudeMessage(activity),
      `${activity.reference}; ${SPECIFIC_ACTIVITY_REFERENCE}; plano aprovado`,
    );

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

  // NOB-110 (F6a, lacuna 4, D4.1): admissional depois da admissão é aviso da conferência, nunca
  // bloqueio (registrar o fato real não desfaz o atraso). Mesmo dia é aceito (D4.2).
  if (facts.exam.examType === "admissional") {
    const timing = admissionalTiming({
      admissionDate: facts.employee.admissionDate,
      performedAt: facts.exam.performedAt,
    });
    if (timing.status === "after")
      warn(
        ADMISSIONAL_AFTER_ADMISSION_CODE,
        "d",
        admissionalTimingMessage(timing)!,
        "NR-7 7.5.8 I",
      );
  }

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
  // NOB-110 (F6c1): o aviso acima segue igual (está no conteúdo arquivado e no hash); a dispensa
  // é outro aviso, só da conferência.
  if (!facts.coordinatorOverlap && !facts.coordinator && facts.pcmsoExempt)
    warn(PCMSO_EXEMPT_ASO_CODE, "f", PCMSO_EXEMPT_ASO_NOTE, "NR-7 7.7.3; NR-01 1.8.6");

  // NOB-110 (F2b, D3.1): sem o registro clínico do examinador, a prévia só avisa; a confirmação de
  // apto/inapto e o ASO assinado do fluxo A é que são recusados (repositório e banco, 0110).
  if (facts.examiner && facts.examinerRecordAt === null)
    warn(
      EXAMINER_CLINICAL_RECORD_MISSING_CODE,
      "g",
      EXAMINER_CLINICAL_RECORD_WARNING,
      EXAMINER_CLINICAL_RECORD_REFERENCE,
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
  // NOB-110 (auditoria C-02): o item d nunca lista como realizado um complementar com resultado
  // pendente (a conferência já bloqueia a prévia; aqui é a defesa da composição pura).
  const own = facts.procedures
    .filter((p) => (p.resultStatus ?? "available") !== "pending")
    .map((p) => ({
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

/** v6: a inscrição escolhida (tipo + número). Sem documento, o número sai vazio (há bloqueio). */
function asoCompany(company: AsoFacts["company"]) {
  const document = companyAsoDocument(company);
  return {
    razaoSocial: company.razaoSocial,
    registrationType: document.type,
    registration: document.ok ? document.number : "",
    logo: company.logo ?? null,
  };
}

export function composeAso(facts: AsoFacts) {
  const readiness = asoReadiness(facts);
  return {
    schemaVersion: ASO_CONTENT_SCHEMA_VERSION,
    status: "preview" as const,
    notice: ASO_PREVIEW_NOTICE,
    reference: REF,
    examType: { code: facts.exam.examType, label: EXAM_TYPE_LABELS[facts.exam.examType] },
    company: asoCompany(facts.company),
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
    // v5: aptidões para atividades específicas (NR-7 7.5.19.2); vazio = seção fora do documento.
    specificAptitudes: asoSpecificAptitudeLines(facts.specificAptitudes ?? []),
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
    // O aviso do registro clínico (F2b) é da conferência, não do documento: o ASO não fala do
    // prontuário, e registrar o atendimento depois não desatualiza a prévia já gerada.
    // O aviso do admissional depois da admissão (F6a) também é só da conferência: o conteúdo e o
    // hash do documento não mudam. Idem o da dispensa do PCMSO (F6c1, NR-7 7.7.3).
    warnings: readiness
      .filter(
        (i) =>
          i.severity === "warning" &&
          i.code !== EXAMINER_CLINICAL_RECORD_MISSING_CODE &&
          i.code !== ADMISSIONAL_AFTER_ADMISSION_CODE &&
          i.code !== PCMSO_EXEMPT_ASO_CODE,
      )
      .map(({ code, message, reference }) => ({ code, message, reference })),
  };
}
export type AsoContent = ReturnType<typeof composeAso>;

export function asoContentHash(content: AsoContent): string {
  return createHash("sha256").update(stableStringify(content)).digest("hex");
}
