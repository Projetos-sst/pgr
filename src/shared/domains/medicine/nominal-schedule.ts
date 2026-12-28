import { EXAM_TYPE_LABELS, EXAM_TYPES, type ExamType } from "../pgr/health-exams";
import { ON_DEMAND_EXAM_TYPES, sortExamTypes } from "./exam-plan";
import { addMonths } from "./nr7-schedule-rules";
import { isClinicalExamProcedure } from "./exam-rules";
import { normalizeForSearch, OTHER_PROCEDURE_CODE } from "./procedure-catalog";
import { procedureLabel } from "./interpretation-criteria";

/**
 * Cronograma nominal de exames do PCMSO (questionário do médico, P2): para cada trabalhador ativo
 * cujo GES/função casa com um item mantido do plano aprovado, os exames previstos por tipo, com o
 * mês previsto e a clínica. Puro (sem banco): o servidor lê plano, trabalhadores e datas.
 *
 * Regras:
 * - casa o GES pelo id quando o item tem o GES de origem (PGR interno); senão pelo nome
 *   normalizado (PGR externo), marcando `matchedBy: "name"` e um aviso para conferência;
 * - item sem função vale para todo o GES; com função, só para quem tem a mesma função (pelo nome);
 * - periódico: último exame do trabalhador NA MESMA EMPRESA (MED-07) + meses do item; sem exame,
 *   data de admissão + meses; sem nenhuma das duas, mês "a definir";
 * - admissional: só para quem não tem exame ADMISSIONAL (não anulado) na empresa, no mês da
 *   admissão. Um periódico, retorno ou mudança de riscos não apaga a linha (NOB-110, F6a, lacuna 4;
 *   NR-7 7.5.8 I): na dúvida, o admissional segue previsto;
 * - retorno, mudança de riscos e demissional: sob demanda (sem mês), uma linha por GES/função e
 *   exame, com a contagem de trabalhadores;
 * - item sem tipos (plano aprovado antes do cronograma por tipo): linha "a definir";
 * - trabalhador sem GES ou sem item no plano: linha de aviso.
 *
 * Privacidade: só nome do trabalhador e exames previstos. Nunca resultado, aptidão ou diagnóstico.
 */

export type NominalSchedulePlanItem = {
  exposureGroup: string;
  jobRole: string;
  gesId: string | null;
  procedureCode: string;
  otherDescription: string | null;
  decision: "kept" | "removed";
  examTypes: readonly ExamType[] | null;
  periodicityMonths: number | null;
  clinicName: string | null;
};

export type NominalScheduleEmployee = {
  id: string;
  name: string;
  status: string;
  gesId: string | null;
  gesName: string | null;
  jobRoleTitle: string | null;
  admissionDate: string | null;
};

export type NominalScheduleExam = {
  performedAt: string;
  companyId: string | null;
  /**
   * Tipo do exame. Só um exame `admissional` tira a linha do admissional (F6a); sem tipo, o exame
   * conta para o último exame do periódico, mas não para o admissional (nada é inferido).
   */
  examType?: ExamType;
};

/** Procedimento complementar realizado (só código e data; nunca o resultado). */
export type NominalScheduleProcedure = {
  procedureCode: string;
  otherDescription: string | null;
  performedAt: string;
  companyId: string | null;
};

export type NominalScheduleInput = {
  companyId: string;
  planItems: readonly NominalSchedulePlanItem[];
  employees: readonly NominalScheduleEmployee[];
  /** Exames de cada trabalhador (qualquer empresa): só os da `companyId` contam. */
  lastExamsByEmployee: Readonly<Record<string, readonly NominalScheduleExam[]>>;
  /**
   * Procedimentos complementares de cada trabalhador (qualquer empresa): o periódico de um
   * complementar parte do último do MESMO procedimento na `companyId`. Ausente = nenhum.
   */
  lastProceduresByEmployee?: Readonly<
    Record<string, readonly NominalScheduleProcedure[]>
  >;
  cycle: { start: string; end: string };
  today: string;
};

export type NominalScheduleKind = "planned" | "on_demand" | "to_define" | "warning";
export type NominalScheduleStatus =
  | "overdue"
  | "in_cycle"
  | "out_of_cycle"
  | "on_demand"
  | "to_define"
  | "warning";

export type NominalScheduleRow = {
  key: string;
  kind: NominalScheduleKind;
  status: NominalScheduleStatus;
  /** Coluna "Função + GES". */
  functionAndGes: string;
  gesName: string | null;
  procedureCode: string | null;
  /** Coluna "Exame". */
  exam: string;
  examTypes: ExamType[];
  /** Coluna "Tipo". */
  typeLabel: string;
  /** Coluna "Periodicidade". */
  periodicity: string;
  employeeId: string | null;
  /** Coluna "Trabalhador". */
  worker: string;
  dueOn: string | null;
  /** "AAAA-MM" do mês previsto (filtro); `null` sem mês. */
  dueMonth: string | null;
  /** Coluna "Mês previsto". */
  monthLabel: string;
  basis: "last_exam" | "admission" | null;
  /** Coluna "Clínica/local". */
  clinic: string;
  matchedBy: "id" | "name" | null;
};

export type NominalSchedule = {
  cycle: { start: string; end: string };
  today: string;
  rows: NominalScheduleRow[];
  warnings: string[];
  summary: {
    employees: number;
    planned: number;
    overdue: number;
    inCycle: number;
    onDemand: number;
    toDefine: number;
    warnings: number;
  };
};

export const SCHEDULE_TO_DEFINE = "a definir";
export const SCHEDULE_ON_DEMAND = "sob demanda";

export const NOMINAL_SCHEDULE_STATUS_LABELS: Record<NominalScheduleStatus, string> = {
  overdue: "Atrasado",
  in_cycle: "No ciclo",
  out_of_cycle: "Fora do ciclo",
  on_demand: "Sob demanda",
  to_define: "A definir",
  warning: "Aviso",
};

const norm = (value: string | null | undefined) => normalizeForSearch(value ?? "");

/** "03/2027" a partir de "2027-03-15". */
export function monthLabelOf(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

const monthsLabel = (months: number) => (months === 1 ? "1 mês" : `${months} meses`);

function statusOf(
  dueOn: string,
  cycle: NominalScheduleInput["cycle"],
  today: string,
): NominalScheduleStatus {
  if (dueOn < today) return "overdue";
  if (dueOn >= cycle.start && dueOn <= cycle.end) return "in_cycle";
  return "out_of_cycle";
}

function lastCompanyExam(
  exams: readonly NominalScheduleExam[] | undefined,
  companyId: string,
): string | null {
  return (
    (exams ?? [])
      .filter((exam) => exam.companyId === companyId)
      .map((exam) => exam.performedAt)
      .sort()
      .at(-1) ?? null
  );
}

/** Último procedimento igual (código e, no 9999, a descrição) na mesma empresa. */
function lastCompanyProcedure(
  procedures: readonly NominalScheduleProcedure[] | undefined,
  companyId: string,
  item: Pick<NominalSchedulePlanItem, "procedureCode" | "otherDescription">,
): string | null {
  const other = norm(item.otherDescription);
  return (
    (procedures ?? [])
      .filter(
        (p) =>
          p.companyId === companyId &&
          p.procedureCode === item.procedureCode &&
          (item.procedureCode !== OTHER_PROCEDURE_CODE ||
            norm(p.otherDescription) === other),
      )
      .map((p) => p.performedAt)
      .sort()
      .at(-1) ?? null
  );
}

/** O item vale para o trabalhador? Pelo GES (id ou nome) e pela função (vazia = todas). */
function matchItem(
  item: NominalSchedulePlanItem,
  employee: NominalScheduleEmployee,
): "id" | "name" | null {
  if (item.jobRole.trim() && norm(item.jobRole) !== norm(employee.jobRoleTitle))
    return null;
  if (item.gesId) return employee.gesId === item.gesId ? "id" : null;
  return employee.gesName && norm(item.exposureGroup) === norm(employee.gesName)
    ? "name"
    : null;
}

const STATUS_ORDER: Record<NominalScheduleKind, number> = {
  planned: 0,
  to_define: 1,
  on_demand: 2,
  warning: 3,
};

export function buildNominalSchedule(input: NominalScheduleInput): NominalSchedule {
  const { cycle, today, companyId } = input;
  const items = input.planItems.filter((item) => item.decision === "kept");
  const rows: NominalScheduleRow[] = [];
  const onDemand = new Map<
    string,
    { item: NominalSchedulePlanItem; types: ExamType[]; workers: Set<string> }
  >();
  const byName = new Set<string>();
  const active = input.employees.filter((employee) => employee.status === "active");

  for (const employee of active) {
    const functionAndGes = `${employee.jobRoleTitle?.trim() || "Sem função"} · ${
      employee.gesName?.trim() || "Sem GES"
    }`;
    const warningRow = (message: string): NominalScheduleRow => ({
      key: `warning:${employee.id}`,
      kind: "warning",
      status: "warning",
      functionAndGes: employee.gesId
        ? functionAndGes
        : employee.jobRoleTitle?.trim()
          ? `${employee.jobRoleTitle.trim()} · sem GES`
          : "Sem GES/função",
      gesName: employee.gesName,
      procedureCode: null,
      exam: message,
      examTypes: [],
      typeLabel: "—",
      periodicity: "—",
      employeeId: employee.id,
      worker: employee.name,
      dueOn: null,
      dueMonth: null,
      monthLabel: "—",
      basis: null,
      clinic: "—",
      matchedBy: null,
    });
    if (!employee.gesId) {
      rows.push(
        warningRow(
          "Trabalhador sem GES/função no cadastro: não há como prever os exames. Complete o cadastro.",
        ),
      );
      continue;
    }
    const matched = items
      .map((item, index) => ({ item, index, by: matchItem(item, employee) }))
      .filter(
        (m): m is { item: NominalSchedulePlanItem; index: number; by: "id" | "name" } =>
          m.by !== null,
      );
    if (!matched.length) {
      rows.push(
        warningRow(
          "Nenhum exame do plano aprovado para o GES/função do trabalhador. Confira o cadastro ou o plano.",
        ),
      );
      continue;
    }
    const lastExam = lastCompanyExam(input.lastExamsByEmployee[employee.id], companyId);
    const hasAdmissional = (input.lastExamsByEmployee[employee.id] ?? []).some(
      (exam) => exam.companyId === companyId && exam.examType === "admissional",
    );
    for (const { item, index, by } of matched) {
      if (by === "name") byName.add(item.exposureGroup);
      const types = sortExamTypes(item.examTypes ?? []);
      const exam = procedureLabel(item.procedureCode, item.otherDescription);
      const base = {
        functionAndGes,
        gesName: employee.gesName,
        procedureCode: item.procedureCode,
        exam: `${item.procedureCode} ${exam}`,
        employeeId: employee.id,
        worker: employee.name,
        clinic: item.clinicName?.trim() || SCHEDULE_TO_DEFINE,
        matchedBy: by,
      };
      if (!types.length) {
        rows.push({
          ...base,
          key: `${employee.id}:${index}:to_define`,
          kind: "to_define",
          status: "to_define",
          examTypes: [],
          typeLabel: SCHEDULE_TO_DEFINE,
          periodicity: SCHEDULE_TO_DEFINE,
          dueOn: null,
          dueMonth: null,
          monthLabel: SCHEDULE_TO_DEFINE,
          basis: null,
        });
        continue;
      }
      if (types.includes("admissional") && !hasAdmissional) {
        const dueOn = employee.admissionDate;
        rows.push({
          ...base,
          key: `${employee.id}:${index}:admissional`,
          kind: dueOn ? "planned" : "to_define",
          status: dueOn ? statusOf(dueOn, cycle, today) : "to_define",
          examTypes: ["admissional"],
          typeLabel: EXAM_TYPE_LABELS.admissional,
          periodicity: "Na admissão",
          dueOn,
          dueMonth: dueOn?.slice(0, 7) ?? null,
          monthLabel: dueOn ? monthLabelOf(dueOn) : SCHEDULE_TO_DEFINE,
          basis: dueOn ? "admission" : null,
        });
      }
      if (types.includes("periodic")) {
        const months = item.periodicityMonths;
        // Exame clínico: último exame ocupacional na empresa. Complementar: último do MESMO
        // procedimento na empresa (um retorno ao trabalho sem o complementar não o renova).
        const last = isClinicalExamProcedure(item.procedureCode)
          ? lastExam
          : lastCompanyProcedure(
              input.lastProceduresByEmployee?.[employee.id],
              companyId,
              item,
            );
        const from = last ?? employee.admissionDate;
        const dueOn = months && from ? addMonths(from, months) : null;
        const periodicRow = (
          on: string | null,
          occurrence: number,
        ): NominalScheduleRow => ({
          ...base,
          key: `${employee.id}:${index}:periodic${occurrence ? `:${occurrence}` : ""}`,
          kind: on ? "planned" : "to_define",
          status: on ? statusOf(on, cycle, today) : "to_define",
          examTypes: ["periodic"],
          typeLabel: EXAM_TYPE_LABELS.periodic,
          periodicity: months ? monthsLabel(months) : SCHEDULE_TO_DEFINE,
          dueOn: on,
          dueMonth: on?.slice(0, 7) ?? null,
          monthLabel: on ? monthLabelOf(on) : SCHEDULE_TO_DEFINE,
          basis: on ? (last ? "last_exam" : "admission") : null,
        });
        rows.push(periodicRow(dueOn, 0));
        // Intervalo menor que o ciclo: recorrências dentro do ciclo, contadas da data prevista.
        // Datas já passadas ficam representadas pela linha atrasada (sem repetir o atraso).
        if (dueOn && months && months < 12) {
          const notBefore = cycle.start > today ? cycle.start : today;
          for (let k = 1; ; k += 1) {
            const next = addMonths(dueOn, months * k);
            if (next > cycle.end) break;
            if (next >= notBefore) rows.push(periodicRow(next, k));
          }
        }
      }
      const demand = types.filter((type) => ON_DEMAND_EXAM_TYPES.includes(type));
      if (demand.length) {
        const key = `${index}`;
        const entry = onDemand.get(key) ?? { item, types: demand, workers: new Set() };
        entry.workers.add(employee.id);
        onDemand.set(key, entry);
      }
    }
  }

  for (const [key, { item, types, workers }] of onDemand) {
    rows.push({
      key: `on_demand:${key}`,
      kind: "on_demand",
      status: "on_demand",
      functionAndGes: `${item.jobRole.trim() || "Todas as funções"} · ${item.exposureGroup}`,
      gesName: item.exposureGroup,
      procedureCode: item.procedureCode,
      exam: `${item.procedureCode} ${procedureLabel(item.procedureCode, item.otherDescription)}`,
      examTypes: types,
      typeLabel: types.map((type) => EXAM_TYPE_LABELS[type]).join(", "),
      periodicity: SCHEDULE_ON_DEMAND,
      employeeId: null,
      worker: `Todos do grupo (${workers.size} trabalhador${workers.size === 1 ? "" : "es"})`,
      dueOn: null,
      dueMonth: null,
      monthLabel: SCHEDULE_ON_DEMAND,
      basis: null,
      clinic: item.clinicName?.trim() || SCHEDULE_TO_DEFINE,
      matchedBy: item.gesId ? "id" : "name",
    });
  }

  rows.sort(
    (a, b) =>
      STATUS_ORDER[a.kind] - STATUS_ORDER[b.kind] ||
      (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
      a.functionAndGes.localeCompare(b.functionAndGes, "pt-BR") ||
      a.worker.localeCompare(b.worker, "pt-BR") ||
      (a.procedureCode ?? "").localeCompare(b.procedureCode ?? "") ||
      EXAM_TYPES.indexOf(a.examTypes[0] ?? "admissional") -
        EXAM_TYPES.indexOf(b.examTypes[0] ?? "admissional"),
  );

  const warnings = [...byName]
    .sort((a, b) => a.localeCompare(b, "pt-BR"))
    .map(
      (name) =>
        `GES "${name}" casado com os trabalhadores pelo nome (plano sem o id do GES, ex.: PGR externo). Confira se é o mesmo grupo do cadastro.`,
    );
  if (items.some((item) => !item.examTypes?.length))
    warnings.push(
      'Há exames do plano aprovado sem tipos de exame definidos (plano anterior ao cronograma por tipo): aparecem como "a definir". Prepare nova versão do plano para o médico coordenador definir.',
    );

  const count = (fn: (row: NominalScheduleRow) => boolean) => rows.filter(fn).length;
  return {
    cycle,
    today,
    rows,
    warnings,
    summary: {
      employees: active.length,
      planned: count((r) => r.kind === "planned"),
      overdue: count((r) => r.status === "overdue"),
      inCycle: count((r) => r.status === "in_cycle"),
      onDemand: count((r) => r.kind === "on_demand"),
      toDefine: count((r) => r.kind === "to_define"),
      warnings: count((r) => r.kind === "warning"),
    },
  };
}

/** Filtros da tela do cronograma: mês ("AAAA-MM"), GES (nome) e tipo de exame. */
export function filterNominalSchedule(
  rows: readonly NominalScheduleRow[],
  filters: { month?: string; ges?: string; type?: string },
): NominalScheduleRow[] {
  return rows.filter(
    (row) =>
      (!filters.month || row.dueMonth === filters.month) &&
      (!filters.ges || norm(row.gesName) === norm(filters.ges)) &&
      (!filters.type || row.examTypes.includes(filters.type as ExamType)),
  );
}

/** Ordenações da tela e do CSV. `month` é a ordem padrão do cronograma (situação e mês). */
export const NOMINAL_SCHEDULE_SORTS = ["month", "worker", "ges", "type"] as const;
export type NominalScheduleSort = (typeof NOMINAL_SCHEDULE_SORTS)[number];
export const NOMINAL_SCHEDULE_SORT_LABELS: Record<NominalScheduleSort, string> = {
  month: "Mês previsto",
  worker: "Trabalhador",
  ges: "Função + GES",
  type: "Tipo de exame",
};

export const isNominalScheduleSort = (value: unknown): value is NominalScheduleSort =>
  typeof value === "string" &&
  (NOMINAL_SCHEDULE_SORTS as readonly string[]).includes(value);

const byDue = (a: NominalScheduleRow, b: NominalScheduleRow) =>
  (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999");
const typeIndex = (row: NominalScheduleRow) =>
  row.examTypes.length ? EXAM_TYPES.indexOf(row.examTypes[0]) : EXAM_TYPES.length;

/**
 * Reordena as linhas (sem alterar o conteúdo). Estável: empates mantêm a ordem padrão do
 * cronograma. Valor desconhecido = ordem padrão.
 */
export function sortNominalSchedule(
  rows: readonly NominalScheduleRow[],
  sort: string | null | undefined,
): NominalScheduleRow[] {
  const list = [...rows];
  if (!isNominalScheduleSort(sort) || sort === "month") return list;
  const compare: Record<
    Exclude<NominalScheduleSort, "month">,
    (a: NominalScheduleRow, b: NominalScheduleRow) => number
  > = {
    worker: (a, b) => a.worker.localeCompare(b.worker, "pt-BR") || byDue(a, b),
    ges: (a, b) =>
      a.functionAndGes.localeCompare(b.functionAndGes, "pt-BR") ||
      a.worker.localeCompare(b.worker, "pt-BR") ||
      byDue(a, b),
    type: (a, b) => typeIndex(a) - typeIndex(b) || byDue(a, b),
  };
  return list.sort(compare[sort]);
}

export const NOMINAL_SCHEDULE_COLUMNS = [
  "Função + GES",
  "Exame",
  "Tipo",
  "Periodicidade",
  "Trabalhador",
  "Mês previsto",
  "Clínica/local",
] as const;

/**
 * Célula do CSV. Texto que começa com `= + - @`, tabulação ou retorno de carro vira texto puro
 * (prefixo `'`): o Excel não o interpreta como fórmula (injeção de CSV por nome ou descrição).
 */
const csvCell = (raw: string) => {
  const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
};

/**
 * CSV do cronograma (separador ";" e BOM UTF-8, para abrir direto no Excel em pt-BR): as 7
 * colunas + situação. Só nome e exames previstos.
 */
export function nominalScheduleCsv(rows: readonly NominalScheduleRow[]): string {
  const header = [...NOMINAL_SCHEDULE_COLUMNS, "Situação"];
  const lines = rows.map((row) =>
    [
      row.functionAndGes,
      row.exam,
      row.typeLabel,
      row.periodicity,
      row.worker,
      row.monthLabel,
      row.clinic,
      NOMINAL_SCHEDULE_STATUS_LABELS[row.status],
    ]
      .map(csvCell)
      .join(";"),
  );
  return `﻿${[header.join(";"), ...lines].join("\r\n")}\r\n`;
}

/** Linha do cronograma congelada no PCMSO (só exibição; sem ids). */
export type FrozenScheduleRow = Pick<
  NominalScheduleRow,
  | "kind"
  | "status"
  | "functionAndGes"
  | "exam"
  | "typeLabel"
  | "periodicity"
  | "worker"
  | "monthLabel"
  | "clinic"
>;

export function freezeNominalSchedule(schedule: NominalSchedule) {
  return {
    cycle: schedule.cycle,
    referenceDate: schedule.today,
    columns: [...NOMINAL_SCHEDULE_COLUMNS],
    rows: schedule.rows.map(
      ({
        kind,
        status,
        functionAndGes,
        exam,
        typeLabel,
        periodicity,
        worker,
        monthLabel,
        clinic,
      }): FrozenScheduleRow => ({
        kind,
        status,
        functionAndGes,
        exam,
        typeLabel,
        periodicity,
        worker,
        monthLabel,
        clinic,
      }),
    ),
    warnings: schedule.warnings,
    summary: schedule.summary,
    note: "Cronograma nominal na data da prévia: só nomes e exames previstos (sem resultados, aptidão ou diagnóstico). Periódico a partir do último exame na empresa ou da admissão; retorno, mudança de riscos e demissional são sob demanda.",
  };
}
export type FrozenNominalSchedule = ReturnType<typeof freezeNominalSchedule>;
