import { z } from "zod";

import { EXAM_TYPE_LABELS, EXAM_TYPES, type ExamType } from "../pgr/health-exams";
import { optionalUuidWith } from "../pgr/form-fields";
import {
  CLINICAL_EXAM_NOTE,
  CLINICAL_EXAM_PROCEDURE_CODE,
  CLINICAL_EXAM_RULE_ID,
  EXAM_RULES,
} from "./exam-rules";
import type { ExamProposal, ProposalGroup } from "./exam-proposal";
import { suggestedPeriodicMonths, type RiskExposure } from "./nr7-schedule-rules";
import { snapshotSources, type RiskBasisSource } from "./pcmso-signed";
import {
  getProcedure,
  OTHER_PROCEDURE_CODE,
  procedureSelectionSchema,
} from "./procedure-catalog";

/**
 * Plano de exames por grupo de exposição (NOB-150, MED-15). A equipe prepara o rascunho a
 * partir da proposta (NOB-147); o médico coordenador mantém, retira com justificativa,
 * acrescenta com justificativa, ajusta a periodicidade e aprova. Aprovado não muda: qualquer
 * alteração exige nova versão.
 */
const justification = z
  .string()
  .trim()
  .min(10, "Justifique (mínimo de 10 caracteres).")
  .max(2000, "Máximo de 2000 caracteres.");
const periodicity = z
  .string()
  .trim()
  .min(3, "Informe a periodicidade.")
  .max(1000, "Máximo de 1000 caracteres.");

/** Exame acrescentado pelo médico sempre tem justificativa, inclusive ao mudar só a periodicidade. */
export const ADDED_ITEM_JUSTIFICATION_MESSAGE =
  "Exame acrescentado pelo médico exige justificativa (mínimo de 10 caracteres). Ela não pode ficar em branco ao alterar a decisão ou a periodicidade.";

/** Mesmo exame no mesmo grupo de exposição e função (índice único `uq_exam_plan_items_procedure`). */
export const EXAM_PLAN_ITEM_DUPLICATE_MESSAGE =
  "Este exame já está no plano para este grupo de exposição e função. Altere a decisão do item existente em vez de acrescentá-lo de novo.";

/**
 * Tipos de exame ocupacional do plano (NR-7 7.5.6), na ordem do enum `exam_type`. Admissional e
 * periódico têm mês previsto no cronograma; retorno, mudança de riscos e demissional são sob
 * demanda (dependem de um evento, sem mês).
 */
export const PLAN_EXAM_TYPES = EXAM_TYPES;
export const ON_DEMAND_EXAM_TYPES: readonly ExamType[] = [
  "change_of_function",
  "return_to_work",
  "dismissal",
];
export const PERIODICITY_MONTHS_MIN = 1;
export const PERIODICITY_MONTHS_MAX = 60;

/** Tipos sem repetição e na ordem do enum (o mesmo conjunto grava sempre igual). */
export const sortExamTypes = (types: readonly ExamType[]): ExamType[] =>
  EXAM_TYPES.filter((type) => types.includes(type));

export const examTypesLabel = (types: readonly ExamType[] | null | undefined) =>
  types?.length
    ? sortExamTypes(types)
        .map((t) => EXAM_TYPE_LABELS[t])
        .join(", ")
    : "";

const examTypesSchema = z
  .array(z.enum(EXAM_TYPES, { error: "Tipo de exame inválido." }), {
    error: "Escolha os tipos de exame.",
  })
  .max(EXAM_TYPES.length, "Tipos de exame repetidos.")
  .transform(sortExamTypes);

const PERIODICITY_MONTHS_MESSAGE = `Informe o intervalo do periódico em meses (${PERIODICITY_MONTHS_MIN} a ${PERIODICITY_MONTHS_MAX}).`;

/** Meses do periódico: vazio → `null` (sem intervalo); texto numérico é convertido. */
const periodicityMonthsSchema = z.preprocess(
  (value) =>
    value === "" || value === null
      ? null
      : typeof value === "string"
        ? Number(value.trim())
        : value,
  z
    .number({ error: PERIODICITY_MONTHS_MESSAGE })
    .int(PERIODICITY_MONTHS_MESSAGE)
    .min(PERIODICITY_MONTHS_MIN, PERIODICITY_MONTHS_MESSAGE)
    .max(PERIODICITY_MONTHS_MAX, PERIODICITY_MONTHS_MESSAGE)
    .nullable()
    .optional(),
);

/** Clínica do exame: vazio → `null` (a definir). */
const clinicIdSchema = z.preprocess(
  (value) => (value === "" ? null : value),
  z.union([z.null(), optionalUuidWith("Clínica inválida.")]),
);

/**
 * Campos do cronograma no item (questionário do médico, P2). Ausente = não muda; `[]`/`null`
 * limpam. A coerência final (periódico exige meses) é conferida no estado resultante.
 */
const scheduleFields = {
  examTypes: examTypesSchema.optional(),
  periodicityMonths: periodicityMonthsSchema,
  clinicId: clinicIdSchema.optional(),
};

/** Só item mantido ou acrescentado exige os meses: retirar um exame nunca os pede. */
function refinePeriodicMonths(
  value: {
    decision?: "kept" | "removed";
    examTypes?: ExamType[];
    periodicityMonths?: number | null;
  },
  ctx: z.RefinementCtx,
) {
  if (
    value.decision !== "removed" &&
    value.examTypes?.includes("periodic") &&
    value.periodicityMonths === null
  )
    ctx.addIssue({
      code: "custom",
      path: ["periodicityMonths"],
      message: PERIODICITY_MONTHS_MESSAGE,
    });
}

export const itemDecisionSchema = z
  .object({
    decision: z.enum(["kept", "removed"], {
      error: "Escolha manter ou retirar o exame.",
    }),
    periodicity,
    justification: justification.optional(),
    ...scheduleFields,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.decision === "removed" && !value.justification)
      ctx.addIssue({
        code: "custom",
        path: ["justification"],
        message: "Justifique a retirada do exame.",
      });
    refinePeriodicMonths(value, ctx);
  });
export type ItemDecisionValues = z.infer<typeof itemDecisionSchema>;

export const addItemSchema = z
  .object({
    exposureGroup: z
      .string()
      .trim()
      .min(1, "Informe o grupo de exposição.")
      .max(500, "Máximo de 500 caracteres."),
    jobRole: z.string().trim().max(500, "Máximo de 500 caracteres.").default(""),
    code: procedureSelectionSchema.shape.code,
    otherDescription: z.string().trim().max(500, "Máximo de 500 caracteres.").optional(),
    periodicity,
    justification,
    ...scheduleFields,
  })
  .strict()
  .superRefine((value, ctx) => {
    refinePeriodicMonths(value, ctx);
    const parsed = procedureSelectionSchema.safeParse({
      code: value.code,
      otherDescription: value.otherDescription,
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
  });
export type AddItemValues = z.infer<typeof addItemSchema>;

export const approvePlanSchema = z
  .object({ note: z.string().trim().max(2000, "Máximo de 2000 caracteres.").optional() })
  .strict();
export type ApprovePlanValues = z.infer<typeof approvePlanSchema>;

export type DraftItem = {
  exposureGroup: string;
  jobRole: string;
  procedureCode: string;
  otherDescription: string | null;
  ruleId: string;
  periodicity: string;
  examTypes: ExamType[];
  periodicityMonths: number | null;
  gesId: string | null;
};

/** Código da Tabela 24 "Ausência de agente nocivo ou de atividades previstas no Anexo IV". */
const NO_NOXIOUS_AGENT_CODE = "09.01.001";

function groupRefs(group: ProposalGroup) {
  return [...group.suggestions.flatMap((s) => s.triggeredBy), ...group.withoutRule];
}

/** GES de origem do grupo quando todos os riscos vêm do mesmo GES do PGR interno. */
function groupGesId(group: ProposalGroup): string | null {
  const ids = new Set(groupRefs(group).map((ref) => ref.gesId ?? null));
  if (ids.size !== 1) return null;
  return [...ids][0];
}

/**
 * Exposição do grupo para a sugestão do periódico (NR-7 7.5.8, II): só quando todos os riscos do
 * grupo são "ausência de agente nocivo" (Tabela 24) o grupo conta como não exposto. Grupo na
 * proposta sempre tem risco validado: nunca é "levantamento não concluído".
 */
function groupExposure(group: ProposalGroup): RiskExposure {
  const refs = groupRefs(group);
  return refs.length && refs.every((ref) => ref.agentCode === NO_NOXIOUS_AGENT_CODE)
    ? "not_exposed"
    : "exposed";
}

export function clinicalExamPeriodicityText(months: number): string {
  return `Em todos os exames ocupacionais (admissional, periódico, retorno ao trabalho, mudança de riscos ocupacionais e demissional; NR-7 7.5.6 e 7.5.7). Periódico a cada ${months} meses: sugestão da NR-7 7.5.8, II, a confirmar ou alterar pelo médico coordenador.`;
}

/**
 * Itens do rascunho: por grupo × função, o exame clínico (todos os tipos; periódico pela sugestão
 * da NR-7 7.5.8, II) e um item por procedimento sugerido pelas regras. Tipos e meses só vêm
 * preenchidos quando o texto da regra os fixa (ex.: audiometria: admissional, periódico anual e
 * demissional); o resto começa vazio para o coordenador definir.
 */
export function draftItemsFromProposal(proposal: ExamProposal): DraftItem[] {
  return proposal.groups.flatMap((group) => {
    const gesId = groupGesId(group);
    // Sem sugestão da norma (levantamento não concluído), nada é inventado: tipos e meses vazios.
    const months = suggestedPeriodicMonths({ exposure: groupExposure(group) });
    const clinical: DraftItem = {
      exposureGroup: group.exposureGroup,
      jobRole: group.jobRole ?? "",
      procedureCode: CLINICAL_EXAM_PROCEDURE_CODE,
      otherDescription: null,
      ruleId: CLINICAL_EXAM_RULE_ID,
      periodicity: months ? clinicalExamPeriodicityText(months) : CLINICAL_EXAM_NOTE.text,
      examTypes: months ? [...EXAM_TYPES] : [],
      periodicityMonths: months,
      gesId,
    };
    const suggested = group.suggestions.map((suggestion): DraftItem => {
      const defaults = EXAM_RULES.find((rule) => rule.id === suggestion.ruleId)?.defaults;
      return {
        exposureGroup: group.exposureGroup,
        jobRole: group.jobRole ?? "",
        procedureCode: suggestion.procedureCode,
        otherDescription: null,
        ruleId: suggestion.ruleId,
        periodicity: suggestion.periodicity,
        examTypes: defaults ? sortExamTypes(defaults.examTypes) : [],
        periodicityMonths: defaults?.periodicityMonths ?? null,
        gesId,
      };
    });
    return [clinical, ...suggested];
  });
}

/** Estado do item que conta para o cronograma e para a aprovação. */
export type ScheduleItemState = {
  decision: "kept" | "removed";
  examTypes: readonly ExamType[] | null;
  periodicityMonths: number | null;
};

/** Problema do item para o cronograma: sem tipos ou periódico sem meses; `null` se completo. */
export function itemScheduleProblem(
  item: ScheduleItemState,
): "missing_types" | "missing_months" | null {
  if (item.decision !== "kept") return null;
  if (!item.examTypes?.length) return "missing_types";
  if (item.examTypes.includes("periodic") && item.periodicityMonths == null)
    return "missing_months";
  return null;
}

export const ITEM_PERIODIC_MONTHS_MESSAGE = PERIODICITY_MONTHS_MESSAGE;

/**
 * Meses gravados no item: só existem com o periódico entre os tipos. Tipos de evento (admissional,
 * retorno, mudança de riscos, demissional) nunca carregam meses; desmarcar o periódico limpa o
 * intervalo para não deixar valor órfão. Tipos nulos (plano anterior) ficam como estão.
 */
export function effectivePeriodicityMonths(
  examTypes: readonly ExamType[] | null,
  months: number | null,
): number | null {
  if (examTypes === null) return months;
  return examTypes.includes("periodic") ? months : null;
}

type GapItem = ScheduleItemState & {
  exposureGroup: string;
  jobRole: string;
  procedureCode: string;
  otherDescription: string | null;
};

const itemLabel = (item: GapItem) =>
  `${item.procedureCode} ${
    item.otherDescription ?? getProcedure(item.procedureCode)?.description ?? ""
  }`.trim() + ` (${item.exposureGroup}${item.jobRole ? ` · ${item.jobRole}` : ""})`;

/**
 * Bloqueio da aprovação (questionário do médico, P2): todo exame mantido ou acrescentado precisa
 * dos tipos de exame, e o periódico, do intervalo em meses. `null` quando o plano está completo.
 */
export function planApprovalGapMessage(items: readonly GapItem[]): string | null {
  const types = items.filter((i) => itemScheduleProblem(i) === "missing_types");
  const months = items.filter((i) => itemScheduleProblem(i) === "missing_months");
  if (!types.length && !months.length) return null;
  const list = (rows: GapItem[]) =>
    rows.slice(0, 5).map(itemLabel).join("; ") +
    (rows.length > 5 ? `; e mais ${rows.length - 5}` : "");
  const parts = [
    types.length
      ? `defina os tipos de exame (admissional, periódico, retorno, mudança de riscos, demissional) de ${types.length} exame(s): ${list(types)}`
      : null,
    months.length
      ? `informe o intervalo em meses do periódico de ${months.length} exame(s): ${list(months)}`
      : null,
  ].filter(Boolean);
  return `O plano não pode ser aprovado ainda: ${parts.join("; e ")}.`;
}

/**
 * Riscos utilizáveis da proposta (validados, de fonte vigente e conferível): os que geram sugestão
 * e os sem regra automática. Ids ordenados, sem repetição — o conjunto sobre o qual o médico
 * decide os exames.
 */
export function proposalUsableRiskIds(proposal: ExamProposal): string[] {
  const ids = new Set<string>();
  for (const group of proposal.groups) {
    for (const suggestion of group.suggestions)
      for (const ref of suggestion.triggeredBy) ids.add(ref.riskId);
    for (const ref of group.withoutRule) ids.add(ref.riskId);
  }
  return [...ids].sort();
}

/**
 * Proveniência gravada no plano: de quais fontes e versões a proposta saiu e o conjunto exato de
 * riscos validados (`riskIds`) sobre o qual o médico decidiu. Validar ou rejeitar um risco na
 * mesma fonte (mesmo id e versão) muda o conjunto e desatualiza o plano.
 */
export function basedOnFromProposal(proposal: ExamProposal) {
  return {
    sources: proposal.basis.map(({ id, kind, title, version, freshness }) => ({
      id,
      kind,
      title,
      version,
      freshness,
    })),
    riskIds: proposalUsableRiskIds(proposal),
    excluded: {
      pending: proposal.excluded.pending.length,
      rejected: proposal.excluded.rejected.length,
      outdated: proposal.excluded.outdated.length,
    },
    withoutRule: proposal.groups.reduce((n, g) => n + g.withoutRule.length, 0),
  };
}

/**
 * Conjunto de riscos gravado no plano (`based_on.riskIds`), ordenado. `null` = plano anterior a
 * esse controle (legado): só as fontes podem ser conferidas.
 */
export function planRiskIds(basedOn: unknown): string[] | null {
  const ids = (basedOn as { riskIds?: unknown } | null)?.riskIds;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return null;
  return [...new Set(ids as string[])].sort();
}

export const sameRiskIds = (a: readonly string[], b: readonly string[]) =>
  [...new Set(a)].sort().join("|") === [...new Set(b)].sort().join("|");

/**
 * Plano × base de riscos vigente:
 * - `current`: mesmas fontes e versões e mesmo conjunto de riscos validados;
 * - `outdated`: fonte, versão ou conjunto de riscos mudou desde o plano;
 * - `legacy`: fontes conferem, mas o plano não gravou o conjunto de riscos (anterior ao controle).
 */
export type PlanBasisStatus = "current" | "outdated" | "legacy";

export function planBasisStatus(
  basedOn: unknown,
  live: { sources: readonly RiskBasisSource[]; riskIds: readonly string[] },
): PlanBasisStatus {
  const sources = snapshotSources((basedOn as { sources?: unknown } | null)?.sources);
  const key = (list: readonly RiskBasisSource[]) =>
    list
      .map((s) => `${s.id}@${s.version}`)
      .sort()
      .join("|");
  if (!sources || key(sources) !== key(live.sources)) return "outdated";
  const riskIds = planRiskIds(basedOn);
  if (riskIds === null) return "legacy";
  return sameRiskIds(riskIds, live.riskIds) ? "current" : "outdated";
}

export type StalePlanBasis = Exclude<PlanBasisStatus, "current">;
export const EXAM_PLAN_BASIS_MESSAGES: Record<StalePlanBasis, string> = {
  outdated:
    "Os riscos validados mudaram desde que este rascunho foi preparado (fonte, versão ou validação de risco): ele não pode ser aprovado. Prepare novo rascunho a partir dos riscos atuais; o desatualizado é arquivado.",
  legacy:
    "Este rascunho é anterior ao controle do conjunto de riscos validados e não pode ser aprovado. Prepare novo rascunho a partir dos riscos atuais; o anterior é arquivado.",
};

export const isOtherProcedure = (code: string) => code === OTHER_PROCEDURE_CODE;

export type ExamPlanByTypeItem = {
  exposureGroup: string;
  jobRole: string;
  procedureCode: string;
  otherDescription: string | null;
  decision: "kept" | "removed";
  examTypes?: readonly ExamType[] | null;
  periodicityMonths?: number | null;
  clinicName?: string | null;
};

const groupLabel = (item: ExamPlanByTypeItem) =>
  `${item.exposureGroup}${item.jobRole ? ` · ${item.jobRole}` : ""}`;

const procedureText = (item: ExamPlanByTypeItem) =>
  item.otherDescription ??
  getProcedure(item.procedureCode)?.description ??
  item.procedureCode;

/** Periodicidade exibida de um item do plano em um tipo de exame (admissão, meses ou sob demanda). */
export function typePeriodicity(
  type: ExamType,
  months: number | null | undefined,
): string {
  if (type === "admissional") return "Na admissão";
  if (type === "periodic") return months ? `A cada ${months} meses` : "a definir";
  return "Sob demanda";
}

/**
 * Plano aprovado organizado por tipo de exame ocupacional (NR-7 7.5.6): uma tabela por tipo com os
 * procedimentos, a periodicidade, a clínica e os GES/funções. Itens sem tipos (plano anterior ao
 * cronograma por tipo) vão para `toDefine`.
 */
export function examPlanByType(items: readonly ExamPlanByTypeItem[]) {
  const kept = items.filter((item) => item.decision === "kept");
  const allGroups = new Set(kept.map(groupLabel));
  const types = EXAM_TYPES.map((type) => {
    const rows = new Map<
      string,
      {
        procedureCode: string;
        description: string;
        periodicity: string;
        clinic: string;
        groups: Set<string>;
      }
    >();
    for (const item of kept) {
      if (!item.examTypes?.includes(type)) continue;
      const periodicity = typePeriodicity(type, item.periodicityMonths);
      const clinic = item.clinicName?.trim() || "a definir";
      const key = `${item.procedureCode}\u0000${item.otherDescription ?? ""}\u0000${periodicity}\u0000${clinic}`;
      const row = rows.get(key) ?? {
        procedureCode: item.procedureCode,
        description: procedureText(item),
        periodicity,
        clinic,
        groups: new Set<string>(),
      };
      row.groups.add(groupLabel(item));
      rows.set(key, row);
    }
    return {
      type,
      label: EXAM_TYPE_LABELS[type],
      procedures: [...rows.values()]
        .sort(
          (a, b) =>
            a.procedureCode.localeCompare(b.procedureCode) ||
            a.description.localeCompare(b.description, "pt-BR"),
        )
        .map(({ groups, ...row }) => ({
          ...row,
          groups:
            allGroups.size > 1 && groups.size === allGroups.size
              ? "Todos os GES/funções do plano"
              : [...groups].sort((a, b) => a.localeCompare(b, "pt-BR")).join("; "),
        })),
    };
  });
  const toDefine = kept
    .filter((item) => !item.examTypes?.length)
    .map((item) => ({
      procedureCode: item.procedureCode,
      description: procedureText(item),
      groups: groupLabel(item),
      clinic: item.clinicName?.trim() || "a definir",
    }));
  return { reference: "NR-7 7.5.6; 7.5.8", types, toDefine };
}
