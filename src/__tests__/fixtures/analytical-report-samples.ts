/**
 * Seis amostras SINTÉTICAS do relatório analítico v5 (NOB-110, F4 §8). Todo dado é fictício e
 * marcado "EXEMPLO": nenhuma empresa, pessoa, CNPJ ou CRM real. Usadas nos testes unitários e no
 * script que gera os PDFs de inspeção (`scripts/medicine/render-analytical-report-samples.ts`).
 */
import type { ExamType } from "@/shared/domains/pgr/health-exams";
import {
  composeAnalyticalReport,
  countCats,
  countClinicalExams,
  countProcedureResults,
  countProcedures,
} from "@/shared/domains/medicine/analytical-report";
import {
  composeAnalyticalReportV5,
  forecastNextPeriod,
  nextPeriodOf,
  protectedSnapshotOf,
  type AnalyticalReportV5Input,
  type V5ClinicalRow,
  type V5ProcedureRow,
  type WorkforceEmployee,
} from "@/shared/domains/medicine/analytical-report-v5";
import { getProcedure } from "@/shared/domains/medicine/procedure-catalog";
import type {
  NominalSchedule,
  NominalScheduleRow,
} from "@/shared/domains/medicine/nominal-schedule";

export const SAMPLE_MARK = "EXEMPLO";

type Person = WorkforceEmployee & { id: string };
type Result = "altered" | "normal" | "none" | "pending";

const PERIOD = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
const GENERATED_ON = "2026-11-20";

function people(
  prefix: string,
  group: string,
  n: number,
  over: Partial<WorkforceEmployee> = {},
): Person[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${String(i + 1).padStart(3, "0")}`,
    status: "active" as const,
    admissionDate: "2023-03-01",
    dismissalDate: null,
    group,
    ...over,
  }));
}

function clinical(
  list: readonly Person[],
  examType: ExamType,
  date: string,
): V5ClinicalRow[] {
  return list.map((p) => ({
    employeeId: p.id,
    examType,
    performedAt: date,
    group: p.group,
  }));
}

/** Um complementar por pessoa da lista; `results` em ordem (o que faltar fica "sem interpretação"). */
function procedures(
  list: readonly Person[],
  code: string,
  results: readonly Result[],
  opts: { otherDescription?: string; standalone?: boolean } = {},
): V5ProcedureRow[] {
  return list.map((p, i) => {
    const r = results[i] ?? "none";
    return {
      employeeId: p.id,
      procedureCode: code,
      otherDescription: opts.otherDescription ?? null,
      resultStatus: r === "pending" ? "pending" : "available",
      resultInterpretation: opts.standalone || r === "none" || r === "pending" ? null : r,
      standalone: opts.standalone ?? false,
      group: p.group,
    };
  });
}

const repeat = (r: Result, n: number): Result[] => Array.from({ length: n }, () => r);

function scheduleRow(
  p: Person,
  procedureCode: string,
  exam: string,
  kind: NominalScheduleRow["kind"],
  status: NominalScheduleRow["status"],
): NominalScheduleRow {
  return {
    key: `${p.id}-${procedureCode}-${kind}`,
    kind,
    status,
    functionAndGes: p.group,
    gesName: p.group,
    procedureCode,
    exam: procedureCode
      ? `${procedureCode} ${getProcedure(procedureCode)?.description ?? exam}`
      : exam,
    examTypes: kind === "planned" ? ["periodic"] : [],
    typeLabel: "Periódico",
    periodicity: "12 meses",
    employeeId: p.id,
    worker: `${SAMPLE_MARK} ${p.id}`,
    dueOn: null,
    dueMonth: null,
    monthLabel: "—",
    basis: "last_exam",
    clinic: "—",
    matchedBy: "id",
  };
}

function schedule(rows: NominalScheduleRow[]): NominalSchedule {
  const cycle = nextPeriodOf(PERIOD.periodEnd);
  return {
    cycle,
    today: GENERATED_ON,
    rows,
    warnings: [],
    summary: {
      employees: new Set(rows.map((r) => r.employeeId)).size,
      planned: rows.filter((r) => r.kind === "planned").length,
      overdue: rows.filter((r) => r.status === "overdue").length,
      inCycle: rows.filter((r) => r.status === "in_cycle").length,
      onDemand: 0,
      toDefine: rows.filter((r) => r.kind === "to_define").length,
      warnings: 0,
    },
  };
}

const groupLookup = (list: readonly Person[]) => {
  const map = new Map(list.map((p) => [p.id, p.group]));
  return (id: string) => map.get(id) ?? "Sem lotação no cadastro";
};

const AUTHOR = {
  name: `Dra. ${SAMPLE_MARK} Fictícia da Silva`,
  registration: `CRM 000000/UF (${SAMPLE_MARK})`,
};

function baseInput(
  over: Partial<AnalyticalReportV5Input> & { people: readonly Person[] },
): AnalyticalReportV5Input {
  const { people: list, ...rest } = over;
  return {
    period: PERIOD,
    generatedOn: GENERATED_ON,
    company: {
      razaoSocial: `${SAMPLE_MARK} — Indústria Fictícia de Embalagens Ltda`,
      cnpj: "11222333000181",
      nomeFantasia: `${SAMPLE_MARK} Embalagens`,
      cnae: "2222-6/00",
      mainActivity: `${SAMPLE_MARK}: fabricação de embalagens de material plástico`,
      riskGrade: 3,
      address: `Rua ${SAMPLE_MARK}, 100 — Cidade Fictícia/UF`,
      phone: null,
    },
    establishments: [
      {
        name: `${SAMPLE_MARK} — Matriz`,
        typeLabel: "Estabelecimento",
        statusLabel: "Ativo",
        location: "Cidade Fictícia/UF",
      },
    ],
    author: AUTHOR,
    simplified: false,
    dimension: "ges",
    employees: list,
    headcount: {
      basis:
        "Efetivo previsto pela estrutura do PGR (GES × função com número de trabalhadores).",
      divergences: [],
      plannedPgr: list.length,
    },
    clinicalRows: [],
    unverifiedOrigin: 0,
    procedureRows: [],
    clinicalCodeIgnored: 0,
    cats: countCats([], 0),
    previous: null,
    revision: null,
    variationDiscussion: null,
    insufficiencyNote: null,
    coordinatorChange: {
      changed: false,
      basis: `Designação única no período: ${AUTHOR.name}.`,
    },
    transferredRecords: null,
    workRelatedDiseaseNote: null,
    forecast: forecastNextPeriod(null, () => ""),
    pcmsoVersions: [
      { kind: "signed", version: 2, date: "2026-02-10", sha256: "0".repeat(64) },
    ],
    exposures: { hasValidatedSource: true, exposureRisks: 3 },
    ...rest,
  };
}

// ── 1. Empresa pequena ───────────────────────────────────────────────────────

function smallCompany(): AnalyticalReportV5Input {
  const prod = people("p", "GES 01 — Produção", 14);
  const adm = people("a", "GES 02 — Administrativo", 4);
  const all = [...prod, ...adm];
  return baseInput({
    people: all,
    company: {
      ...baseInput({ people: [] }).company,
      razaoSocial: `${SAMPLE_MARK} — Serralheria Fictícia ME`,
      nomeFantasia: `${SAMPLE_MARK} Serralheria`,
      riskGrade: 3,
    },
    clinicalRows: [
      ...clinical(all.slice(0, 16), "periodic", "2026-03-10"),
      ...clinical(adm.slice(0, 1), "admissional", "2026-05-04"),
    ],
    procedureRows: [
      ...procedures(prod, "0281", [
        ...repeat("normal", 11),
        "altered",
        "altered",
        "pending",
      ]),
      ...procedures(adm.slice(0, 2), "0693", ["normal", "normal"]),
    ],
    forecast: forecastNextPeriod(
      schedule([
        ...all.map((p) => scheduleRow(p, "0295", "Exame clínico", "planned", "in_cycle")),
        ...prod.map((p) => scheduleRow(p, "0281", "Audiometria", "planned", "in_cycle")),
      ]),
      groupLookup(all),
    ),
    variationDiscussion: null,
  });
}

// ── 2. Vários setores ────────────────────────────────────────────────────────

function multiSectorPeople() {
  const a = people("a", "GES 01 — Extrusão", 14);
  const b = people("b", "GES 02 — Impressão", 9);
  const c = people("c", "GES 03 — Expedição", 7);
  const d = people("d", "GES 04 — Laboratório", 3);
  const none = people("n", "Sem lotação no cadastro", 2);
  return { a, b, c, d, none, all: [...a, ...b, ...c, ...d, ...none] };
}

function multiSector(): AnalyticalReportV5Input {
  const { a, b, c, d, none, all } = multiSectorPeople();
  return baseInput({
    people: all,
    company: { ...baseInput({ people: [] }).company, riskGrade: 3 },
    clinicalRows: [
      ...clinical(all, "periodic", "2026-04-15"),
      ...clinical(b.slice(0, 2), "admissional", "2025-12-01"),
      ...clinical(c.slice(0, 1), "return_to_work", "2026-06-20"),
    ],
    unverifiedOrigin: 1,
    procedureRows: [
      ...procedures(a, "0281", [
        ...repeat("altered", 4),
        ...repeat("normal", 9),
        "pending",
      ]),
      ...procedures(b, "0281", [...repeat("altered", 3), ...repeat("normal", 6)]),
      ...procedures(c, "0281", [...repeat("normal", 6), "none"]),
      ...procedures(d, "0281", ["altered", "normal", "normal"]),
      ...procedures([...a, ...b].slice(0, 20), "0693", [
        ...repeat("normal", 17),
        ...repeat("altered", 3),
      ]),
      ...procedures(d, "0583", [], { standalone: true }),
      ...procedures(none, "0281", ["normal", "normal"]),
      ...procedures(a.slice(0, 6), "9999", repeat("normal", 6), {
        otherDescription: `${SAMPLE_MARK} dosagem fictícia de solvente`,
      }),
    ],
    clinicalCodeIgnored: 2,
    cats: countCats([{ type: "typical" }, { type: "typical" }, { type: "commute" }], 1),
    forecast: forecastNextPeriod(
      schedule([
        ...all.map((p) => scheduleRow(p, "0295", "Exame clínico", "planned", "in_cycle")),
        ...[...a, ...b, ...c, ...d].map((p) =>
          scheduleRow(p, "0281", "Audiometria", "planned", "in_cycle"),
        ),
        ...d.map((p) => scheduleRow(p, "0583", "Hemograma", "planned", "in_cycle")),
        scheduleRow(c[0], "0693", "Espirometria", "planned", "overdue"),
        ...none.map((p) => scheduleRow(p, "", "a definir", "to_define", "to_define")),
      ]),
      groupLookup(all),
      [
        {
          examType: "admissional",
          estimate: 6,
          note: "Expansão prevista da Expedição (EXEMPLO).",
        },
      ],
    ),
    insufficiencyNote: `${SAMPLE_MARK}: dois trabalhadores sem lotação no cadastro; a coordenação pediu a correção ao RH.`,
  });
}

// ── 3. Histórico comparativo (anterior v4 finalizado) ───────────────────────

export function previousV4Content() {
  const { a, b, c, all } = multiSectorPeople();
  const rows = [
    ...procedures(a, "0281", [...repeat("altered", 2), ...repeat("normal", 12)]),
    ...procedures(b, "0281", [...repeat("normal", 9)]),
    ...procedures([...a, ...b].slice(0, 18), "0693", [
      ...repeat("normal", 14),
      ...repeat("altered", 4),
    ]),
    ...procedures(c, "0281", repeat("normal", 7)),
  ].map((r) => ({
    procedureCode: r.procedureCode,
    otherDescription: r.otherDescription,
    resultStatus: r.resultStatus,
    resultInterpretation: r.resultInterpretation,
  }));
  return composeAnalyticalReport({
    period: { periodStart: "2024-11-01", periodEnd: "2025-10-31" },
    company: {
      razaoSocial: `${SAMPLE_MARK} — Indústria Fictícia de Embalagens Ltda`,
      cnpj: "11222333000181",
      riskGrade: 3,
    },
    employees: all.length - 3,
    author: AUTHOR,
    simplified: false,
    clinical: {
      ...countClinicalExams(clinical(all.slice(0, 30), "periodic", "2025-04-10")),
      unverifiedOrigin: 0,
    },
    complementary: countProcedures(rows),
    complementaryResults: countProcedureResults(rows),
    cats: countCats([{ type: "typical" }], 0),
    previous: null,
    variationDiscussion: null,
    insufficiencyNote: null,
  });
}

function withHistory(): AnalyticalReportV5Input {
  return {
    ...multiSector(),
    previous: {
      id: "00000000-0000-4000-8000-0000000000e1",
      version: 1,
      periodStart: "2024-11-01",
      periodEnd: "2025-10-31",
      content: previousV4Content(),
      notice: null,
    },
    variationDiscussion: `${SAMPLE_MARK}: aumento de audiometrias alteradas na Extrusão após a troca da linha 2; a coordenação recomendou reavaliação do ruído no PGR. Texto fictício para inspeção.`,
  };
}

// ── 4. Simplificado (7.6.6) ─────────────────────────────────────────────────

function simplified(): AnalyticalReportV5Input {
  const all = people("s", "GES 01 — Escritório", 20);
  return baseInput({
    people: all,
    company: {
      ...baseInput({ people: [] }).company,
      razaoSocial: `${SAMPLE_MARK} — Escritório Contábil Fictício ME`,
      nomeFantasia: `${SAMPLE_MARK} Contábil`,
      cnae: "6920-6/01",
      mainActivity: `${SAMPLE_MARK}: atividades de contabilidade`,
      riskGrade: 2,
    },
    simplified: true,
    clinicalRows: clinical(all, "periodic", "2026-02-02"),
    procedureRows: procedures(all.slice(0, 4), "0583", [
      "normal",
      "normal",
      "normal",
      "altered",
    ]),
    exposures: { hasValidatedSource: true, exposureRisks: 0 },
  });
}

// ── 5. Dados insuficientes ──────────────────────────────────────────────────

function insufficient(): AnalyticalReportV5Input {
  const known = people("k", "GES 01 — Montagem", 6);
  const noDate = people("u", "GES 01 — Montagem", 3, { admissionDate: null });
  const gone = people("g", "GES 01 — Montagem", 1, {
    status: "dismissed",
    dismissalDate: null,
  });
  const all = [...known, ...noDate, ...gone];
  return baseInput({
    people: all,
    company: { ...baseInput({ people: [] }).company, riskGrade: null, cnae: null },
    headcount: {
      basis: "A estrutura do PGR não traz GES × função com o número de trabalhadores.",
      divergences: [],
      plannedPgr: null,
    },
    clinicalRows: clinical(known.slice(0, 4), "periodic", "2026-07-01"),
    procedureRows: procedures(known.slice(0, 4), "0281", repeat("none", 4)),
    coordinatorChange: {
      changed: true,
      basis: `Duas designações no período (${SAMPLE_MARK}): até 2026-03-31 e a partir de 2026-04-01.`,
    },
    transferredRecords: {
      status: "not_received",
      note: `${SAMPLE_MARK}: o médico anterior não entregou os prontuários até a geração.`,
    },
    exposures: { hasValidatedSource: false, exposureRisks: 0 },
    pcmsoVersions: [],
    insufficiencyNote: `${SAMPLE_MARK}: cadastro com datas faltando; efetivo e cobertura não calculados.`,
  });
}

// ── 6. Grupos pequenos (proteção) + retificação ─────────────────────────────

function smallGroupsPeople() {
  const a = people("a", "GES 01 — Caldeiraria", 6);
  const b = people("b", "GES 02 — Pintura", 5);
  const c = people("c", "GES 03 — Manutenção", 4);
  const d = people("d", "GES 04 — Almoxarifado", 3);
  const e = people("e", "GES 05 — Portaria", 1);
  return { a, b, c, d, e, all: [...a, ...b, ...c, ...d, ...e] };
}

function smallGroupsInput(extraAltered: boolean): AnalyticalReportV5Input {
  const { a, b, c, d, e, all } = smallGroupsPeople();
  return baseInput({
    people: all,
    clinicalRows: clinical(all, "periodic", "2026-05-12"),
    procedureRows: [
      ...procedures(a, "0281", [...repeat("altered", 3), ...repeat("normal", 3)]),
      ...procedures(b, "0281", repeat("normal", 5)),
      ...procedures(c, "0281", repeat("normal", 4)),
      ...procedures(d, "0281", ["altered", "normal", "normal"]),
      ...procedures(e, "0281", [extraAltered ? "altered" : "normal"]),
      ...procedures(b.slice(0, 2), "9999", ["normal", "altered"], {
        otherDescription: `${SAMPLE_MARK} dosagem fictícia A`,
      }),
      ...procedures(c.slice(0, 3), "9999", ["normal", "normal", "normal"], {
        otherDescription: `${SAMPLE_MARK} dosagem fictícia B`,
      }),
    ],
  });
}

function smallGroups(): AnalyticalReportV5Input {
  const original = composeAnalyticalReportV5(smallGroupsInput(false));
  return {
    ...smallGroupsInput(true),
    revision: {
      supersedes: {
        id: "00000000-0000-4000-8000-0000000000e6",
        version: 1,
        snapshot: protectedSnapshotOf(original),
      },
      reason: `${SAMPLE_MARK}: audiometria da Portaria reinterpretada depois da versão 1 (resultado chegou do laboratório).`,
    },
  };
}

export const smallCompanyFixture = smallCompany;
export const multiSectorFixture = multiSector;
export const withHistoryFixture = withHistory;
export const simplifiedFixture = simplified;
export const insufficientDataFixture = insufficient;
export const smallGroupsFixture = smallGroups;

export const ANALYTICAL_REPORT_SAMPLES = {
  "pequena-empresa": smallCompany,
  multissetor: multiSector,
  "historico-comparativo": withHistory,
  simplificado: simplified,
  "dados-insuficientes": insufficient,
  "grupos-pequenos": smallGroups,
} as const;

export type AnalyticalReportSampleName = keyof typeof ANALYTICAL_REPORT_SAMPLES;
