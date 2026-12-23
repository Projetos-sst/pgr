import { z } from "zod";

import { EXAM_TYPE_LABELS, EXAM_TYPES, type ExamType } from "../pgr/health-exams";
import {
  ANALYTICAL_REPORT_NOTICE,
  CAT_TYPE_LABELS,
  comparableIndicators,
  countClinicalExams,
  type countCats,
  type IndicatorSource,
  type ResultCell,
} from "./analytical-report";
import {
  formGroups,
  K_CELL,
  K_GROUP,
  OTHER_GROUPS_LABEL,
  protectHierarchy,
  PROTECTION_RULE_VERSION,
  REVISION_DIFF_THRESHOLD,
  RESULT_KEYS,
  snapshotKey,
  type HierarchyBreakdownInput,
  type HierarchyGroupInput,
  type ProtectedCells,
  type ProtectedSnapshot,
  type ResultCounts,
} from "./analytical-report-protection";
import { ON_DEMAND_EXAM_TYPES } from "./exam-plan";
import { isClinicalExamProcedure } from "./exam-rules";
import { procedureLabel } from "./interpretation-criteria";
import type { NominalSchedule } from "./nominal-schedule";
import { addDays, addMonths } from "./nr7-schedule-rules";
import { ANALYTICAL_REPORT_OWNERSHIP, type pcmsoHeadcount } from "./pcmso-definitive";
import { OTHER_PROCEDURE_CODE } from "./procedure-catalog";

/**
 * Relatório analítico definitivo do PCMSO, conteúdo v5 (NOB-110, F4; NR-7 7.6.2 a 7.6.6). Documento
 * próprio da organização, separado do PCMSO e citado por ele; não é transmitido ao Ministério da
 * Saúde nem ao eSocial. Regras de contagem:
 * - aptidão e inaptidão nunca são resultado anormal (alínea c só usa a interpretação registrada
 *   do complementar); nenhuma doença ou nexo é inferido (alínea d: informação insuficiente);
 * - ausência de dado não é zero: "informação insuficiente" com o motivo;
 * - exame anulado não conta (nem os complementares dele); aproveitamento não é nova realização;
 *   o 0295 registrado como complementar fica fora de b e c e é contado à parte;
 * - complementares avulsos (#200) entram em b e, sem interpretação por desenho, em c como
 *   pendentes ou sem interpretação; nunca em a;
 * - todo percentual traz numerador, denominador e o nome do denominador; célula protegida não tem
 *   percentual; denominador zero → informação insuficiente;
 * - previstos para o período seguinte só para o periódico (cronograma nominal); admissional,
 *   retorno, mudança de riscos e demissional são "sob demanda", sem número inventado;
 * - proteção estatística hierárquica (`protectHierarchy`), com parâmetros gravados no conteúdo.
 * O conteúdo guarda só agregados: nenhum id de pessoa, nome, CPF ou célula bruta protegida.
 */
export const ANALYTICAL_REPORT_SCHEMA_VERSION = 5;

export const ANALYTICAL_DIMENSIONS = ["ges", "job_role", "work_unit"] as const;
export type AnalyticalDimension = (typeof ANALYTICAL_DIMENSIONS)[number];
export const isAnalyticalDimension = (value: unknown): value is AnalyticalDimension =>
  typeof value === "string" &&
  (ANALYTICAL_DIMENSIONS as readonly string[]).includes(value);
export const ANALYTICAL_DIMENSION_LABELS: Record<AnalyticalDimension, string> = {
  ges: "GES (setor)",
  job_role: "Função",
  work_unit: "Unidade operacional",
};
export const NO_ALLOCATION_LABEL = "Sem lotação no cadastro";
export const INSUFFICIENT = "informação insuficiente";
const NO_ALLOCATION_SHARE_LIMIT = 0.2;

export const TRANSFERRED_RECORDS_STATUSES = [
  "received",
  "received_insufficient",
  "not_received",
] as const;
export type TransferredRecordsStatus = (typeof TRANSFERRED_RECORDS_STATUSES)[number];
export const TRANSFERRED_RECORDS_LABELS: Record<TransferredRecordsStatus, string> = {
  received: "Prontuários recebidos",
  received_insufficient: "Prontuários recebidos, mas insuficientes",
  not_received: "Prontuários não recebidos",
};

/** Exames sob demanda no cronograma (sem mês): nunca recebem número gerado. */
export const ON_DEMAND_FORECAST_TYPES: readonly ExamType[] = [
  "admissional",
  ...ON_DEMAND_EXAM_TYPES,
];

// ── Entrada (Zod) ────────────────────────────────────────────────────────────

const isoDate = (label: string) =>
  z
    .string({ error: `Informe ${label}.` })
    .regex(/^\d{4}-\d{2}-\d{2}$/, `Informe ${label} (AAAA-MM-DD).`)
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), `${label} inválida.`);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo de ${max.toLocaleString("pt-BR")} caracteres.`)
    .transform((v) => (v === "" ? undefined : v))
    .optional();

const transferredRecordsSchema = z
  .object({
    status: z.enum(TRANSFERRED_RECORDS_STATUSES, "Situação dos prontuários inválida."),
    note: optionalText(2000),
  })
  .strict()
  .refine((v) => v.status === "received" || !!v.note, {
    path: ["note"],
    message:
      "Descreva o que faltou ou não foi recebido (NR-7 7.6.4): a nota é obrigatória nesta situação.",
  });

const forecastEstimateSchema = z
  .object({
    examType: z.enum(
      ON_DEMAND_FORECAST_TYPES as [ExamType, ...ExamType[]],
      "Estimativa só para exames sob demanda (admissional, retorno, mudança de riscos, demissional).",
    ),
    estimate: z
      .number({ error: "Informe a estimativa (número inteiro)." })
      .int("Informe um número inteiro.")
      .min(0, "A estimativa não é negativa.")
      .max(100000, "Estimativa acima do limite."),
    note: optionalText(500),
  })
  .strict();

const reportFields = {
  simplified: z.boolean().default(false),
  variationDiscussion: optionalText(10000),
  insufficiencyNote: optionalText(5000),
  dimension: z.enum(ANALYTICAL_DIMENSIONS, "Recorte inválido.").default("ges"),
  transferredRecords: transferredRecordsSchema.optional(),
  workRelatedDiseaseNote: optionalText(5000),
  forecastEstimates: z
    .array(forecastEstimateSchema)
    .max(ON_DEMAND_FORECAST_TYPES.length)
    .refine(
      (list) => new Set(list.map((e) => e.examType)).size === list.length,
      "Uma estimativa por tipo de exame.",
    )
    .optional(),
};

export const analyticalReportV5InputSchema = z
  .object({
    periodStart: isoDate("a data inicial do período"),
    periodEnd: isoDate("a data final do período"),
    ...reportFields,
  })
  .strict();
export type AnalyticalReportV5Values = z.output<typeof analyticalReportV5InputSchema>;

/** Retificação do mesmo período (sem período no corpo; o da versão substituída vale). */
export const analyticalReportRevisionSchema = z
  .object({
    revisionReason: z
      .string({ error: "Informe o motivo da retificação." })
      .trim()
      .min(10, "Descreva o motivo da retificação (mínimo de 10 caracteres).")
      .max(2000, "Máximo de 2.000 caracteres."),
    ...reportFields,
  })
  .strict();
export type AnalyticalReportRevisionValues = z.output<
  typeof analyticalReportRevisionSchema
>;

// ── Percentuais ──────────────────────────────────────────────────────────────

export type Percentage =
  | {
      status: "published";
      percent: number;
      numerator: number;
      denominator: number;
      denominatorLabel: string;
    }
  | { status: "protected"; note: string }
  | { status: "insufficient"; note: string };

/** Percentual com o denominador explícito; célula protegida não tem percentual. */
export function percentage(
  numerator: ResultCell | null,
  denominator: ResultCell | null,
  denominatorLabel: string,
): Percentage {
  if (numerator === null || denominator === null)
    return {
      status: "insufficient",
      note: `${INSUFFICIENT}: ${denominatorLabel} desconhecido`,
    };
  if (typeof numerator !== "number" || typeof denominator !== "number")
    return { status: "protected", note: "não publicado (célula protegida)" };
  if (denominator === 0)
    return {
      status: "insufficient",
      note: `${INSUFFICIENT}: ${denominatorLabel} igual a zero`,
    };
  return {
    status: "published",
    percent: Math.round((numerator / denominator) * 1000) / 10,
    numerator,
    denominator,
    denominatorLabel,
  };
}

export function formatPercentage(p: Percentage | null | undefined): string {
  if (!p) return "—";
  if (p.status !== "published") return p.note;
  return `${p.percent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} % (${p.numerator} ÷ ${p.denominator}, sobre ${p.denominatorLabel})`;
}

const sumCells = (a: ResultCell, b: ResultCell): ResultCell =>
  typeof a === "number" && typeof b === "number" ? a + b : "*";

/** % de alterados sobre resultados interpretados e cobertura da interpretação (D2). */
export function resultPercentages(cells: ProtectedCells, performed: number) {
  const interpreted = sumCells(cells.altered, cells.normal);
  return {
    alteredPercent: percentage(cells.altered, interpreted, "resultados interpretados"),
    interpretationCoverage: percentage(interpreted, performed, "realizados"),
  };
}

// ── Efetivo (§2.2) ───────────────────────────────────────────────────────────

export type WorkforceEmployee = {
  status: "active" | "on_leave" | "dismissed";
  admissionDate: string | null;
  dismissalDate: string | null;
  /** Grupo do recorte (rótulo) pela lotação do cadastro na data da geração. */
  group: string;
};

const presentOn = (e: WorkforceEmployee, date: string) =>
  e.admissionDate !== null &&
  e.admissionDate <= date &&
  !(e.status === "dismissed" && e.dismissalDate === null) &&
  (e.dismissalDate === null || e.dismissalDate >= date);

export const WORKFORCE_GROUP_HEADCOUNT_BASIS = `Efetivo do grupo no fim do período: trabalhadores com data de admissão até o fim e sem desligamento antes dele; sem data de admissão, ou desligado sem data, fica fora (conservador: o grupo pode não atingir o mínimo).`;

/** Efetivo da empresa no fim do período, por grupo (formação dos grupos; conservador). */
export function groupHeadcounts(
  employees: readonly WorkforceEmployee[],
  periodEnd: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of employees)
    if (presentOn(e, periodEnd)) out.set(e.group, (out.get(e.group) ?? 0) + 1);
  return out;
}

export type WorkforceFigure = {
  key: string;
  label: string;
  value: number | null;
  source: string;
  referenceDate: string;
  note: string | null;
};

/**
 * Divergências do efetivo (§2.2), cada uma com fonte e data, sem ajustar número nenhum. A
 * reconciliação cadastro × estrutura do PGR é a do PCMSO (`pcmsoHeadcount`, mesma regra e mesmo
 * texto); o relatório acrescenta só a comparação que é dele: cadastro na data da geração × ativos
 * no fim do período (pelas datas de admissão e desligamento).
 */
export function workforceDivergences(input: {
  headcount: Pick<ReturnType<typeof pcmsoHeadcount>, "divergences">;
  generatedOn: string;
  atGeneration: number;
  periodEnd: { date: string; value: number | null };
}): string[] {
  const out = input.headcount.divergences.map(
    (d) =>
      `${d.replace(/\.$/, "")} (fontes: cadastro de trabalhadores e estrutura do PGR; data de referência: ${input.generatedOn}).`,
  );
  if (input.periodEnd.value !== null && input.periodEnd.value !== input.atGeneration)
    out.push(
      `Cadastro de trabalhadores: ${input.atGeneration} ativo(s) e afastado(s) na data da geração (${input.generatedOn}); ${input.periodEnd.value} ativo(s) no fim do período (${input.periodEnd.date}), pelas datas de admissão e desligamento. Os dois números são mostrados; nenhum foi ajustado.`,
    );
  return out;
}

export function workforceFigures(input: {
  employees: readonly WorkforceEmployee[];
  period: { start: string; end: string };
  generatedOn: string;
  plannedPgr: number | null;
  evaluatedWorkers: number;
}) {
  const { employees, period, generatedOn } = input;
  const missingAdmission = employees.filter((e) => e.admissionDate === null).length;
  const dismissedWithoutDate = employees.filter(
    (e) => e.status === "dismissed" && e.dismissalDate === null,
  ).length;
  const qualityIssues = missingAdmission + dismissedWithoutDate;
  const atGeneration = employees.filter((e) => e.status !== "dismissed").length;
  const count = (date: string) =>
    qualityIssues ? null : employees.filter((e) => presentOn(e, date)).length;
  const start = count(period.start);
  const end = count(period.end);
  const mean = start !== null && end !== null ? Math.floor((start + end) / 2) : null;
  const insufficientNote = qualityIssues
    ? `${INSUFFICIENT}: ${missingAdmission} trabalhador(es) sem data de admissão e ${dismissedWithoutDate} desligado(s) sem data no cadastro`
    : null;
  const registry = "Cadastro de trabalhadores (datas de admissão e desligamento)";
  const figures: WorkforceFigure[] = [
    {
      key: "at_generation",
      label: "Ativos e afastados no cadastro",
      value: atGeneration,
      source: "Cadastro de trabalhadores (situação ativo ou afastado)",
      referenceDate: generatedOn,
      note: null,
    },
    {
      key: "period_start",
      label: "Ativos no início do período",
      value: start,
      source: registry,
      referenceDate: period.start,
      note: insufficientNote,
    },
    {
      key: "period_end",
      label: "Ativos no fim do período",
      value: end,
      source: registry,
      referenceDate: period.end,
      note: insufficientNote,
    },
    {
      key: "mean",
      label: "Efetivo médio do período ((início + fim) ÷ 2, arredondado para baixo)",
      value: mean,
      source: registry,
      referenceDate: `${period.start} a ${period.end}`,
      note: insufficientNote,
    },
    {
      key: "quality",
      label: "Sem data de admissão, ou desligado sem data",
      value: qualityIssues,
      source: registry,
      referenceDate: generatedOn,
      note: null,
    },
    {
      key: "planned",
      label: "Efetivo previsto na estrutura do PGR",
      value: input.plannedPgr,
      source: "Estrutura do PGR (número de trabalhadores por GES e função)",
      referenceDate: generatedOn,
      note:
        input.plannedPgr === null
          ? `${INSUFFICIENT}: a estrutura do PGR não traz GES × função com o número de trabalhadores`
          : null,
    },
    {
      key: "evaluated",
      label: "Trabalhadores avaliados (distintos, com exame clínico no período)",
      value: input.evaluatedWorkers,
      source: "Exames clínicos registrados (não anulados, desta empresa)",
      referenceDate: `${period.start} a ${period.end}`,
      note: null,
    },
  ];
  return {
    figures,
    atGeneration,
    periodStart: start,
    periodEnd: end,
    mean,
    qualityIssues,
    plannedPgr: input.plannedPgr,
    evaluatedWorkers: input.evaluatedWorkers,
    coverage: percentage(input.evaluatedWorkers, mean, "efetivo médio do período"),
  };
}

// ── 7.6.6 e 7.7.4 ───────────────────────────────────────────────────────────

/**
 * NR-7 7.6.6 (D6): GR 1–2 até 25 empregados, GR 3–4 até 10. Elegível só se TODOS os números
 * conhecidos (ativos na geração, ativos no fim do período, previsto no PGR) ficarem no limite;
 * algum desconhecido → não elegível.
 */
export function simplificationEligibilityV5(
  riskGrade: number | null,
  numbers: { atGeneration: number; periodEnd: number | null; plannedPgr: number | null },
) {
  const listed = [
    {
      label: "Ativos e afastados no cadastro (data da geração)",
      value: numbers.atGeneration,
    },
    { label: "Ativos no fim do período", value: numbers.periodEnd },
    { label: "Efetivo previsto na estrutura do PGR", value: numbers.plannedPgr },
  ];
  const text = listed
    .map((n) => `${n.label}: ${n.value === null ? INSUFFICIENT : n.value}`)
    .join("; ");
  if (riskGrade === null)
    return {
      eligible: false,
      limit: null,
      numbers: listed,
      basis: `Grau de risco da empresa não cadastrado: a simplificação do 7.6.6 não pode ser verificada. ${text}.`,
    };
  const limit = riskGrade <= 2 ? 25 : 10;
  const unknown = listed.some((n) => n.value === null);
  const eligible = !unknown && listed.every((n) => (n.value as number) <= limit);
  return {
    eligible,
    limit,
    numbers: listed,
    basis: `Grau de risco ${riskGrade}; limite do 7.6.6: ${limit} empregados. ${text}.${
      unknown ? " Número desconhecido: não elegível (nada é presumido)." : ""
    }`,
  };
}

export type ExposureSummary = {
  /** Fonte de riscos com risco validado existe? `false` = sem fonte ou sem risco validado. */
  hasValidatedSource: boolean;
  /** Riscos validados de agentes físicos, químicos, biológicos ou ergonômicos. */
  exposureRisks: number;
};

/** NR-7 7.7.4 / NR-01 1.8.6 (D7): condição a condição, nunca presumida. */
export function exemptionConditions(
  riskGrade: number | null,
  exposures: ExposureSummary,
) {
  const conditions = [
    {
      key: "size",
      label: "Porte MEI, ME ou EPP (NR-01 1.8.6)",
      state: "não cadastrado",
      favorable: null as boolean | null,
    },
    {
      key: "risk_grade",
      label: "Grau de risco 1 ou 2",
      state: riskGrade === null ? "não cadastrado" : `grau de risco ${riskGrade}`,
      favorable: riskGrade === null ? null : riskGrade <= 2,
    },
    {
      key: "digital_declaration",
      label: "Declaração das informações digitais (NR-01 1.8.6)",
      state: "não cadastrada",
      favorable: null as boolean | null,
    },
    {
      key: "exposures",
      label: "Nenhuma exposição a agentes físicos, químicos, biológicos e ergonômicos",
      state: !exposures.hasValidatedSource
        ? "nenhum risco validado no PGR (sem conclusão)"
        : exposures.exposureRisks > 0
          ? `há riscos validados no PGR desses agentes (${exposures.exposureRisks})`
          : "nenhum risco validado desses agentes no PGR (sem conclusão)",
      favorable:
        exposures.hasValidatedSource && exposures.exposureRisks > 0 ? false : null,
    },
  ];
  const allFavorable = conditions.every((c) => c.favorable === true);
  return {
    status: "not_presumed" as const,
    conditions,
    note: allFavorable
      ? "Hipótese de dispensa (NR-7 7.7.4): confirmar com o responsável. A dispensa nunca é presumida."
      : "A dispensa do relatório (NR-7 7.7.4) não é presumida: as condições do NR-01 1.8.6 não estão todas cadastradas e favoráveis.",
    reference: "NR-7 7.7.4; NR-01 1.8.6",
  };
}

// ── Prontuários transferidos (§2.7) ──────────────────────────────────────────

export type CoordinatorChange = { changed: boolean; basis: string };

export function transferredRecordsItem(
  change: CoordinatorChange,
  declaration: { status: TransferredRecordsStatus; note?: string | null } | null,
) {
  if (!change.changed)
    return {
      status: "no_change" as const,
      note: "Sem troca de médico responsável no período (fonte: designações do coordenador do PCMSO).",
      basis: change.basis,
      declaration: null,
      reference: "NR-7 7.6.3; 7.6.4",
    };
  return {
    status: "declared" as const,
    note: `Houve troca de médico responsável no período. Declaração do coordenador: ${
      declaration ? TRANSFERRED_RECORDS_LABELS[declaration.status] : "—"
    }.`,
    basis: change.basis,
    declaration: declaration
      ? { status: declaration.status, note: declaration.note ?? null }
      : null,
    reference: "NR-7 7.6.3; 7.6.4",
  };
}

// ── Previstos para o próximo período (§2.8) ──────────────────────────────────

export function nextPeriodOf(periodEnd: string) {
  const start = addDays(periodEnd, 1);
  return { start, end: addDays(addMonths(start, 12), -1) };
}

export type ForecastEstimate = {
  examType: ExamType;
  estimate: number;
  note?: string | null;
};

/**
 * Previstos a partir do cronograma nominal (ciclo = período seguinte). Só o periódico tem número
 * (linhas `planned` dentro do ciclo); sob demanda é texto; estimativa só se o médico digitar.
 */
export function forecastNextPeriod(
  schedule: NominalSchedule | null,
  groupOf: (employeeId: string) => string,
  estimates: readonly ForecastEstimate[] = [],
) {
  const onDemand = ON_DEMAND_FORECAST_TYPES.map((examType) => {
    const estimate = estimates.find((e) => e.examType === examType);
    return {
      examType,
      label: EXAM_TYPE_LABELS[examType],
      text: "sob demanda",
      estimate: estimate
        ? {
            value: estimate.estimate,
            note: estimate.note ?? null,
            label: "estimativa do médico",
          }
        : null,
    };
  });
  if (!schedule)
    return {
      status: "insufficient" as const,
      period: null,
      note: `${INSUFFICIENT}: sem plano de exames aprovado, o cronograma nominal do período seguinte não existe. Nenhum número é estimado.`,
      periodic: null,
      onDemand,
      toDefineWorkers: null,
      overdue: null,
      reference: "NR-7 7.6.2; modelo do médico (exames para o ano seguinte)",
    };
  const inCycle = schedule.rows.filter(
    (r) =>
      r.kind === "planned" && r.status === "in_cycle" && r.examTypes.includes("periodic"),
  );
  const byProcedure = new Map<
    string,
    { procedureCode: string; description: string; count: number }
  >();
  const byGroup = new Map<string, number>();
  let clinical = 0;
  for (const row of inCycle) {
    const code = row.procedureCode ?? "";
    if (isClinicalExamProcedure(code)) clinical += 1;
    else {
      const description = row.exam.replace(/^\d{4}\s+/, "");
      const key = `${code}\u0000${description}`;
      const entry = byProcedure.get(key) ?? {
        procedureCode: code,
        description,
        count: 0,
      };
      entry.count += 1;
      byProcedure.set(key, entry);
    }
    if (row.employeeId) {
      const group = groupOf(row.employeeId);
      byGroup.set(group, (byGroup.get(group) ?? 0) + 1);
    }
  }
  const workers = (rows: typeof schedule.rows) =>
    new Set(rows.map((r) => r.employeeId).filter(Boolean)).size;
  return {
    status: "available" as const,
    period: schedule.cycle,
    note: "Periódicos previstos pelo cronograma nominal (plano aprovado × trabalhadores ativos na data da geração). Admissional, retorno ao trabalho, mudança de riscos e demissional são sob demanda: sem número gerado; só a estimativa digitada pelo médico, rotulada.",
    periodic: {
      clinicalExams: clinical,
      complementary: [...byProcedure.values()].sort(
        (a, b) =>
          a.procedureCode.localeCompare(b.procedureCode) ||
          a.description.localeCompare(b.description, "pt-BR"),
      ),
      total: inCycle.length,
      byGroup: [...byGroup.entries()]
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => a.label.localeCompare(b.label, "pt-BR")),
    },
    onDemand,
    toDefineWorkers: workers(schedule.rows.filter((r) => r.kind === "to_define")),
    overdue: schedule.rows.filter((r) => r.status === "overdue").length,
    reference: "NR-7 7.6.2; modelo do médico (exames para o ano seguinte)",
  };
}

// ── Contagens por recorte ────────────────────────────────────────────────────

export type V5ClinicalRow = {
  employeeId: string;
  examType: ExamType;
  performedAt: string;
  group: string;
};

export type V5ProcedureRow = {
  employeeId: string;
  procedureCode: string;
  otherDescription: string | null;
  resultStatus: "available" | "pending" | null;
  resultInterpretation: "normal" | "altered" | null;
  /** Complementar avulso (#200): sem exame clínico e sem interpretação, por desenho. */
  standalone: boolean;
  group: string;
};

export const procedureRowKey = (code: string, description: string) =>
  `${code}|${description.toLocaleLowerCase("pt-BR")}`;

const emptyCounts = (): ResultCounts => ({
  performed: 0,
  altered: 0,
  normal: 0,
  withoutInterpretation: 0,
  resultPending: 0,
});

function addResult(counts: ResultCounts, row: V5ProcedureRow) {
  counts.performed += 1;
  if (row.resultStatus === "pending") counts.resultPending += 1;
  else if (!row.standalone && row.resultInterpretation === "altered") counts.altered += 1;
  else if (!row.standalone && row.resultInterpretation === "normal") counts.normal += 1;
  else counts.withoutInterpretation += 1;
}

type ProcedureAggregate = {
  key: string;
  procedureCode: string;
  description: string;
  counts: ResultCounts;
  standalone: number;
  groups: Map<string, { counts: ResultCounts; workers: Set<string> }>;
};

function aggregateProcedures(rows: readonly V5ProcedureRow[]) {
  const byKey = new Map<string, ProcedureAggregate>();
  for (const row of rows) {
    const description = procedureLabel(row.procedureCode, row.otherDescription);
    const key = procedureRowKey(row.procedureCode, description);
    const entry =
      byKey.get(key) ??
      ({
        key,
        procedureCode: row.procedureCode,
        description,
        counts: emptyCounts(),
        standalone: 0,
        groups: new Map(),
      } satisfies ProcedureAggregate);
    addResult(entry.counts, row);
    if (row.standalone) entry.standalone += 1;
    const group = entry.groups.get(row.group) ?? {
      counts: emptyCounts(),
      workers: new Set(),
    };
    addResult(group.counts, row);
    group.workers.add(row.employeeId);
    entry.groups.set(row.group, group);
    byKey.set(key, entry);
  }
  return [...byKey.values()].sort(
    (a, b) =>
      a.procedureCode.localeCompare(b.procedureCode) ||
      a.description.localeCompare(b.description, "pt-BR"),
  );
}

const groupInputs = (
  groups: Map<string, { counts: ResultCounts; workers: Set<string> }>,
  headcounts: Map<string, number>,
): HierarchyGroupInput[] =>
  [...groups.entries()].map(([label, g]) => ({
    label,
    row: g.counts,
    workers: g.workers.size,
    headcount: headcounts.get(label) ?? 0,
  }));

function noAllocationWarning(groups: readonly HierarchyGroupInput[]) {
  const total = groups.reduce((s, g) => s + g.row.performed, 0);
  const none = groups.find((g) => g.label === NO_ALLOCATION_LABEL)?.row.performed ?? 0;
  return total && none / total > NO_ALLOCATION_SHARE_LIMIT
    ? `${INSUFFICIENT}: mais de 20 % dos realizados são de trabalhadores sem lotação no cadastro; o recorte não permite comparar grupos.`
    : null;
}

const OTHERS_9999_LABEL = `Outros procedimentos (${OTHER_PROCEDURE_CODE})`;

// ── Comparação (alínea f) ────────────────────────────────────────────────────

type PreviousContent = IndicatorSource & {
  schemaVersion?: number;
  items: IndicatorSource["items"] & {
    c?: {
      status?: string;
      byProcedure?: {
        procedureCode: string;
        description: string;
        performed?: number;
        altered?: ResultCell;
        normal?: ResultCell;
      }[];
    };
  };
};

export type PreviousReportV5Ref = {
  id: string;
  version: number;
  periodStart: string;
  periodEnd: string;
  /** Conteúdo arquivado já pela visualização protegida (v2/v3 com a proteção atual). */
  content: unknown;
  /** D14: anterior não finalizado (usado por falta de finalizado), com aviso. */
  notice: string | null;
};

function alteredPercentOf(row: { altered?: ResultCell; normal?: ResultCell }) {
  if (row.altered === undefined || row.normal === undefined) return null;
  return percentage(
    row.altered,
    sumCells(row.altered, row.normal),
    "resultados interpretados",
  );
}

function comparePercentages(
  current: { procedureCode: string; description: string; alteredPercent: Percentage }[],
  previous: PreviousContent,
) {
  const prev =
    previous.items.c?.status === "partial" ? (previous.items.c.byProcedure ?? []) : [];
  return current.flatMap((row) => {
    const before = prev.find(
      (p) => p.procedureCode === row.procedureCode && p.description === row.description,
    );
    if (!before) return [];
    const was = alteredPercentOf(before);
    const indicator = `% de alterados — ${row.procedureCode} ${row.description}`;
    if (!was || was.status !== "published" || row.alteredPercent.status !== "published")
      return [
        {
          indicator,
          previous: was ? formatPercentage(was) : INSUFFICIENT,
          current: formatPercentage(row.alteredPercent),
          difference: "não comparável (célula protegida ou sem interpretação)",
        },
      ];
    const diff = Math.round((row.alteredPercent.percent - was.percent) * 10) / 10;
    return [
      {
        indicator,
        previous: formatPercentage(was),
        current: formatPercentage(row.alteredPercent),
        difference: `${diff >= 0 ? "+" : ""}${diff.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} p.p.`,
      },
    ];
  });
}

// ── Composição v5 ────────────────────────────────────────────────────────────

export type PcmsoVersionRef = {
  kind: "preview" | "signed";
  version: number;
  date: string;
  sha256: string;
};

export type AnalyticalReportV5Input = {
  period: { periodStart: string; periodEnd: string };
  generatedOn: string;
  company: {
    razaoSocial: string;
    cnpj: string | null;
    nomeFantasia: string | null;
    cnae: string | null;
    mainActivity: string | null;
    riskGrade: number | null;
    address: string | null;
    phone: string | null;
  };
  establishments: readonly {
    name: string;
    typeLabel: string | null;
    statusLabel: string;
    location: string | null;
  }[];
  author: { name: string; registration: string };
  simplified: boolean;
  dimension: AnalyticalDimension;
  employees: readonly WorkforceEmployee[];
  headcount: { basis: string; divergences: readonly string[]; plannedPgr: number | null };
  clinicalRows: readonly V5ClinicalRow[];
  unverifiedOrigin: number;
  procedureRows: readonly V5ProcedureRow[];
  /** Registros 0295 lançados como complementar (ignorados em b e c). */
  clinicalCodeIgnored: number;
  cats: ReturnType<typeof countCats>;
  previous: PreviousReportV5Ref | null;
  revision: {
    supersedes: {
      id: string;
      version: number;
      snapshot: ProtectedSnapshot;
      /** Células publicadas das versões ainda mais antigas do mesmo período (cadeia completa). */
      earlier?: readonly ProtectedSnapshot[];
    };
    reason: string;
  } | null;
  variationDiscussion: string | null;
  insufficiencyNote: string | null;
  coordinatorChange: CoordinatorChange;
  transferredRecords: { status: TransferredRecordsStatus; note?: string | null } | null;
  workRelatedDiseaseNote: string | null;
  forecast: ReturnType<typeof forecastNextPeriod>;
  pcmsoVersions: readonly PcmsoVersionRef[];
  exposures: ExposureSummary;
};

const NOT_REQUIRED = (item: string) => ({
  status: "not_required" as const,
  note: `Alínea ${item} não exigida: a organização se enquadra no 7.6.6 e o coordenador optou pelo relatório simplificado (alíneas a e b).`,
  reference: "NR-7 7.6.6",
});

export const SUPPRESSION_NOTE_V5 = `Proteção estatística (decisão de produto pela LGPD e pela recomendação ANAMT-RQ-18; não é exigência da NR-7): procedimento com menos de ${K_CELL} realizados mostra as contagens "<3"; quando alterados ou normais ficam entre 1 e 2, as duas contagens aparecem como "*". No recorte, um grupo só aparece sozinho com pelo menos ${K_GROUP} realizados, ${K_GROUP} trabalhadores distintos e efetivo de ${K_GROUP}; os demais somam em "${OTHER_GROUPS_LABEL}". Célula protegida num grupo protege a mesma coluna no procedimento e no total (e o inverso), para nada ser deduzido por subtração. Numa retificação, alterados e normais só aparecem se mudarem 0 ou pelo menos ${REVISION_DIFF_THRESHOLD} em relação à versão substituída. Célula protegida não tem percentual.`;

export function composeAnalyticalReportV5(input: AnalyticalReportV5Input) {
  const period = { start: input.period.periodStart, end: input.period.periodEnd };
  const simplified = input.simplified;
  const headcounts = groupHeadcounts(input.employees, period.end);

  // Alínea a (exames clínicos).
  const clinical = countClinicalExams([...input.clinicalRows]);
  const evaluated = new Set(input.clinicalRows.map((r) => r.employeeId));
  const workforce = workforceFigures({
    employees: input.employees,
    period,
    generatedOn: input.generatedOn,
    plannedPgr: input.headcount.plannedPgr,
    evaluatedWorkers: evaluated.size,
  });
  const clinicalGroups = new Map<
    string,
    { counts: ResultCounts; workers: Set<string> }
  >();
  const seen = new Set<string>();
  for (const row of input.clinicalRows) {
    const key = `${row.employeeId}\u0000${row.examType}\u0000${row.performedAt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const g = clinicalGroups.get(row.group) ?? {
      counts: emptyCounts(),
      workers: new Set(),
    };
    g.counts.performed += 1;
    g.workers.add(row.employeeId);
    clinicalGroups.set(row.group, g);
  }
  const clinicalInputs = groupInputs(clinicalGroups, headcounts);
  const clinicalFormed = formGroups(clinicalInputs);

  // Alíneas b e c (complementares).
  const procedures = aggregateProcedures(input.procedureRows);
  const others9999 = procedures.filter((p) => p.procedureCode === OTHER_PROCEDURE_CODE);
  const breakdowns: HierarchyBreakdownInput[] = procedures
    .filter((p) => p.procedureCode !== OTHER_PROCEDURE_CODE || others9999.length === 1)
    .map((p) => ({
      key: p.key,
      label:
        p.procedureCode === OTHER_PROCEDURE_CODE
          ? OTHERS_9999_LABEL
          : `${p.procedureCode} ${p.description}`,
      procedureKey: p.key,
      groups: groupInputs(p.groups, headcounts),
    }));
  const overall = procedures.reduce((s, p) => {
    for (const k of ["performed", ...RESULT_KEYS] as const) s[k] += p.counts[k];
    return s;
  }, emptyCounts());
  const protectedTable = protectHierarchy({
    overall,
    procedures: procedures.map((p) => ({ key: p.key, row: p.counts })),
    breakdowns,
    previous: input.revision
      ? [input.revision.supersedes.snapshot, ...(input.revision.supersedes.earlier ?? [])]
      : null,
  });

  // Realizados por recorte (alínea b): mesma formação; os "9999" somados numa linha só (D12).
  const merged9999 = new Map<string, { counts: ResultCounts; workers: Set<string> }>();
  for (const p of others9999)
    for (const [label, g] of p.groups) {
      const m = merged9999.get(label) ?? { counts: emptyCounts(), workers: new Set() };
      m.counts.performed += g.counts.performed;
      g.workers.forEach((w) => m.workers.add(w));
      merged9999.set(label, m);
    }
  const performedUnits = [
    ...procedures
      .filter((p) => p.procedureCode !== OTHER_PROCEDURE_CODE)
      .map((p) => ({
        label: `${p.procedureCode} ${p.description}`,
        groups: groupInputs(p.groups, headcounts),
      })),
    ...(others9999.length
      ? [{ label: OTHERS_9999_LABEL, groups: groupInputs(merged9999, headcounts) }]
      : []),
  ].map((unit) => {
    const formed = formGroups(unit.groups);
    return {
      label: unit.label,
      published: formed.groups.length > 0,
      reason: formed.reason,
      warning: noAllocationWarning(unit.groups),
      rows: formed.groups.map((g) => ({
        label: g.label,
        others: g.others,
        performed: g.row.performed,
      })),
    };
  });

  const byProcedureC = procedures.map((p) => {
    const cells = protectedTable.procedures[p.key];
    return {
      procedureCode: p.procedureCode,
      description: p.description,
      performed: p.counts.performed,
      standalone: p.standalone,
      ...cells,
      ...resultPercentages(cells, p.counts.performed),
    };
  });
  const byGroupC = [
    ...protectedTable.breakdowns.map((b) => {
      const source = breakdowns.find((x) => x.key === b.key)!;
      return {
        key: b.key,
        label: b.label,
        published: b.published,
        reason: b.reason,
        warning: b.published ? noAllocationWarning(source.groups) : null,
        rows: b.groups.map((g) => ({
          label: g.label,
          others: g.others,
          performed: g.performed,
          ...g.cells,
          ...resultPercentages(g.cells, g.performed),
        })),
      };
    }),
    ...(others9999.length > 1
      ? [
          {
            key: `${OTHER_PROCEDURE_CODE}|*`,
            label: OTHERS_9999_LABEL,
            published: false,
            reason:
              'Recorte de resultados não publicado: há mais de um procedimento "9999" e somá-los no recorte permitiria deduzir células (os resultados ficam só no quadro por procedimento).',
            warning: null,
            rows: [],
          },
        ]
      : []),
  ];

  const eligibility = simplificationEligibilityV5(input.company.riskGrade, {
    atGeneration: workforce.atGeneration,
    periodEnd: workforce.periodEnd,
    plannedPgr: input.headcount.plannedPgr,
  });

  const items = {
    a: {
      status: "available" as const,
      total: clinical.total,
      byType: clinical.byType,
      duplicatesIgnored: clinical.duplicatesIgnored,
      unverifiedOrigin: input.unverifiedOrigin,
      evaluatedWorkers: evaluated.size,
      coverage: workforce.coverage,
      byGroup: {
        published: clinicalFormed.groups.length > 0,
        reason: clinicalFormed.reason,
        warning: noAllocationWarning(clinicalInputs),
        rows: clinicalFormed.groups.map((g) => ({
          label: g.label,
          others: g.others,
          exams: g.row.performed,
          evaluated: g.workers,
        })),
      },
      criteria:
        "Exames clínicos registrados com data de realização no período e realizados nesta empresa (empresa de origem registrada ou confirmada, MED-07), sem os anulados. Registros repetidos (mesmo funcionário, tipo e data) contam uma vez. Exames sem origem comprovada ficam fora e são informados à parte. Aptidão não é resultado: o exame clínico não tem coluna de anormais.",
      reference: "NR-7 7.6.2 a",
    },
    b: {
      status: "available" as const,
      total: overall.performed,
      standaloneTotal: procedures.reduce((s, p) => s + p.standalone, 0),
      byProcedure: procedures.map((p) => ({
        procedureCode: p.procedureCode,
        description: p.description,
        count: p.counts.performed,
        standalone: p.standalone,
      })),
      clinicalCodeIgnored: input.clinicalCodeIgnored,
      byGroup: performedUnits,
      criteria:
        "Exames complementares realizados no período nesta empresa: os de exames clínicos não anulados e os avulsos não anulados (sem exame clínico, #200). O 0295 (exame clínico) lançado como complementar fica fora e é contado à parte. Aproveitamento de exame anterior não é nova realização: o complementar conta uma vez, na data e no exame de origem. Código e descrição da Tabela 27 do eSocial; no recorte, os procedimentos 9999 somam numa linha sem a descrição.",
      reference: "NR-7 7.6.2 b",
    },
    c: simplified
      ? NOT_REQUIRED("c")
      : {
          status: "partial" as const,
          performed: overall.performed,
          ...protectedTable.overall,
          ...resultPercentages(protectedTable.overall, overall.performed),
          byProcedure: byProcedureC,
          byGroup: byGroupC,
          criteria:
            "Exames complementares do período (mesmo critério da alínea b), pela interpretação do resultado registrada pelo médico examinador ou pelo coordenador: alterado ou normal. Aptidão (apto, apto com restrição, inapto) nunca é resultado anormal. Sem dado individual do trabalhador.",
          note: "Resultado pendente não é normal; resultado sem interpretação registrada não é normal nem alterado: os dois aparecem à parte. % de alterados sobre resultados interpretados (alterados + normais), com a cobertura da interpretação ao lado.",
          standaloneNote:
            "Complementares avulsos não guardam interpretação (CEM art. 73 e 76): entram como resultado pendente ou sem interpretação registrada.",
          suppression: SUPPRESSION_NOTE_V5,
          reference: "NR-7 7.6.2 c; 7.6.4",
        },
    d: simplified
      ? NOT_REQUIRED("d")
      : {
          status: "insufficient" as const,
          note: "Não há no sistema registro clínico autorizado de diagnóstico de doença relacionada ao trabalho: incidência e prevalência não são calculadas. Nada é inferido de CID, aptidão, restrição, afastamento, risco, nome de exame, CAT ou NTEP.",
          doctorAssessment: input.workRelatedDiseaseNote,
          doctorAssessmentLabel:
            "Avaliação do médico sobre doenças relacionadas ao trabalho (texto livre, agregado, sem contagem gerada)",
          reference: "NR-7 7.6.2 d; 7.6.4",
        },
    e: simplified
      ? NOT_REQUIRED("e")
      : {
          status: "registered_only" as const,
          ...input.cats,
          criteria:
            "CAT com número registrado no módulo de incidentes, não canceladas, com data de emissão no período. A plataforma não emite CAT nem recebe do eSocial: zero significa nenhuma CAT registrada no sistema, não ausência de eventos. Sem recorte por setor (risco de identificação) e sem taxa.",
          reference: "NR-7 7.6.2 e",
        },
  };

  const previousContent = input.previous?.content as PreviousContent | undefined;
  const f = simplified
    ? NOT_REQUIRED("f")
    : input.previous && previousContent
      ? {
          status: "compared" as const,
          previous: {
            id: input.previous.id,
            version: input.previous.version,
            periodStart: input.previous.periodStart,
            periodEnd: input.previous.periodEnd,
          },
          previousNotice: input.previous.notice,
          criteriaNote:
            (previousContent.schemaVersion ?? 1) < 5
              ? "O relatório anterior usa critério anterior à v5: a alínea b não incluía os complementares avulsos e contava complementares de exames anulados e o 0295 lançado como complementar. Parte da diferença pode vir da mudança de critério."
              : null,
          comparisons: compareCounts(items, previousContent),
          percentComparisons: comparePercentages(byProcedureC, previousContent),
          discussion: input.variationDiscussion ?? "",
          discussionAuthor: input.author.name,
          scope:
            "Comparação dos totais da empresa e por procedimento; os recortes não são comparados entre relatórios (grupos mudam de nome e de composição).",
          reference: "NR-7 7.6.2 f",
        }
      : {
          status: "no_previous" as const,
          note: "Não há relatório analítico anterior registrado no sistema para comparação. Nenhum histórico é presumido.",
          reference: "NR-7 7.6.2 f",
        };

  return {
    schemaVersion: ANALYTICAL_REPORT_SCHEMA_VERSION,
    status: "preview" as const,
    notice: ANALYTICAL_REPORT_NOTICE,
    document: {
      title: "Relatório analítico anual do PCMSO",
      separation:
        "Documento próprio, separado do PCMSO e citado por ele (versão, SHA-256 e finalização próprios). Não é transmitido ao Ministério da Saúde nem ao eSocial; a apresentação a SST/CIPA é registrada à parte, sem ata gerada.",
      reference: "NR-7 7.6.2 a 7.6.6",
    },
    ownership: ANALYTICAL_REPORT_OWNERSHIP,
    generatedOn: input.generatedOn,
    period: {
      ...period,
      basis: input.previous
        ? `Anual, a partir do relatório anterior (versão ${input.previous.version}, ${input.previous.periodStart} a ${input.previous.periodEnd}) — NR-7 7.6.2.`
        : "Primeiro relatório analítico registrado no sistema para a empresa — NR-7 7.6.2.",
    },
    company: {
      ...input.company,
      cnpj: input.company.cnpj ?? "",
      establishments: [...input.establishments],
    },
    author: { ...input.author, role: "Médico responsável pelo PCMSO (NR-7 7.6.2)" },
    workforce: {
      figures: workforce.figures,
      coverage: workforce.coverage,
      basis: input.headcount.basis,
      groupHeadcountBasis: WORKFORCE_GROUP_HEADCOUNT_BASIS,
      divergences: [...input.headcount.divergences],
    },
    dimension: {
      key: input.dimension,
      label: ANALYTICAL_DIMENSION_LABELS[input.dimension],
      basis: `Uma dimensão por relatório (escolhida pelo coordenador), para os recortes não se cruzarem. Lotação pelo cadastro do trabalhador na data da geração (${input.generatedOn}): o sistema não guarda histórico de lotação. Sem lotação → "${NO_ALLOCATION_LABEL}".`,
    },
    accessScope:
      "Acesso da conta do coordenador a toda a empresa conferido na geração (sem escopo restrito a unidade).",
    simplification: { ...eligibility, applied: simplified, reference: "NR-7 7.6.6" },
    exemption: exemptionConditions(input.company.riskGrade, input.exposures),
    items: { ...items, f },
    forecast: input.forecast,
    transferredRecords: transferredRecordsItem(
      input.coordinatorChange,
      input.transferredRecords,
    ),
    insufficiency: { doctorNote: input.insufficiencyNote, reference: "NR-7 7.6.4" },
    pcmsoVersions: {
      items: [...input.pcmsoVersions],
      note: input.pcmsoVersions.length
        ? "Versões do PCMSO com data no período (prévias geradas e PCMSO assinados registrados). Só referência: nenhum texto do PCMSO é copiado."
        : "Nenhuma versão do PCMSO com data no período registrada no sistema.",
    },
    presentation: {
      status: "outside_content" as const,
      note: "A apresentação e a discussão com os responsáveis por SST e a CIPA, quando existente (NR-7 7.6.5), são registradas depois, fora deste conteúdo (que é imutável). Nenhuma ata ou lista de presença é gerada.",
      reference: "NR-7 7.6.5",
    },
    schedule: {
      status: "not_included" as const,
      note: "Cronograma anual programado × realizado: fora desta versão do relatório.",
    },
    suppression: {
      ruleVersion: PROTECTION_RULE_VERSION,
      kCell: K_CELL,
      kGroup: K_GROUP,
      revisionDiffThreshold: REVISION_DIFF_THRESHOLD,
      dimension: input.dimension,
      note: SUPPRESSION_NOTE_V5,
    },
    revision: input.revision
      ? {
          supersedesReportId: input.revision.supersedes.id,
          supersedesVersion: input.revision.supersedes.version,
          reason: input.revision.reason,
          note: `Retificação da versão ${input.revision.supersedes.version} do mesmo período. A versão substituída fica arquivada, com o hash; as células protegidas nela continuam protegidas aqui.`,
        }
      : null,
  };
}
export type AnalyticalReportV5Content = ReturnType<typeof composeAnalyticalReportV5>;

function compareCounts(
  items: {
    a: IndicatorSource["items"]["a"];
    b: IndicatorSource["items"]["b"];
    e: { status: string };
  },
  previous: PreviousContent,
) {
  const current = comparableIndicators({ items: items as IndicatorSource["items"] });
  const before = comparableIndicators(previous);
  const currentHasCats = items.e.status === "registered_only";
  const previousHasCats = previous.items.e.status === "registered_only";
  const isCat = (name: string) => name.startsWith("CAT");
  const prev = new Map(before.map((i) => [i.indicator, i.value]));
  const cur = new Map(current.map((i) => [i.indicator, i.value]));
  return [...new Set([...prev.keys(), ...cur.keys()])]
    .filter((name) => !isCat(name) || (currentHasCats && previousHasCats))
    .map((indicator) => {
      const was = prev.get(indicator) ?? 0;
      const now = cur.get(indicator) ?? 0;
      return { indicator, previous: was, current: now, difference: now - was };
    });
}

/**
 * Células protegidas de um conteúdo arquivado (v4 ou v5; v2/v3 já pela visualização de legado),
 * base da retificação: só o que foi publicado, nunca o dado bruto.
 */
export function protectedSnapshotOf(content: unknown): ProtectedSnapshot {
  const c = (content as { items?: { c?: Record<string, unknown> } } | null)?.items?.c;
  const cells: Record<string, ProtectedCells> = {};
  const breakdowns: Record<string, string[]> = {};
  if (!c || c.status !== "partial") return { cells, breakdowns };
  const cellsOf = (row: Record<string, unknown>) =>
    Object.fromEntries(
      RESULT_KEYS.map((k) => [k, row[k] as ResultCell]),
    ) as ProtectedCells;
  cells[snapshotKey.total()] = cellsOf(c);
  for (const row of (c.byProcedure ?? []) as Record<string, unknown>[])
    cells[
      snapshotKey.procedure(
        procedureRowKey(String(row.procedureCode), String(row.description)),
      )
    ] = cellsOf(row);
  for (const unit of (c.byGroup ?? []) as {
    key?: string;
    published: boolean;
    rows: (Record<string, unknown> & { label: string; others: boolean })[];
  }[]) {
    if (!unit.key || !unit.published) continue;
    breakdowns[unit.key] = unit.rows.filter((r) => !r.others).map((r) => r.label);
    for (const row of unit.rows)
      cells[snapshotKey.group(unit.key, row.label)] = cellsOf(row);
  }
  return { cells, breakdowns };
}

export { CAT_TYPE_LABELS, EXAM_TYPES };
