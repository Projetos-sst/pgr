/**
 * Linha de base "na abertura do ciclo" (NOB-110, F5a §4.3): `factsBefore` antes e depois do início,
 * `today` = início (vencido antes vira herdado), metas só de linhas `planned`, sem nome. Dados
 * fictícios.
 */
import {
  baselineFactsBefore,
  examTargetsFromNominal,
} from "@/shared/domains/medicine/action-schedule-realization";
import { basisText } from "@/shared/domains/medicine/action-schedule";
import {
  buildNominalSchedule,
  type NominalSchedulePlanItem,
} from "@/shared/domains/medicine/nominal-schedule";

const COMPANY = "company-exemplo";
const item = (over: Partial<NominalSchedulePlanItem>): NominalSchedulePlanItem => ({
  exposureGroup: "GES EXEMPLO",
  jobRole: "",
  gesId: "ges-1",
  procedureCode: "0295",
  otherDescription: null,
  decision: "kept",
  examTypes: ["admissional", "periodic", "return_to_work"],
  periodicityMonths: 12,
  clinicName: null,
  ...over,
});

describe("data-limite dos fatos", () => {
  it("aprovação antes do início: dia seguinte à aprovação", () => {
    expect(baselineFactsBefore("2027-02-20", "2027-03-01")).toBe("2027-02-21");
  });
  it("aprovação depois do início: o início do ciclo", () => {
    expect(baselineFactsBefore("2027-04-15", "2027-03-01")).toBe("2027-03-01");
  });
  it("frase da base declarada", () => {
    expect(basisText({ factsBefore: "2027-03-01", activeOn: "2027-04-15" })).toBe(
      "Programação de exames calculada com os registros anteriores a 01/03/2027 e os trabalhadores ativos em 15/04/2027.",
    );
  });
});

describe("metas a partir do cronograma nominal", () => {
  const planItems = [
    item({}),
    item({ procedureCode: "0281", examTypes: ["periodic"], periodicityMonths: 6 }),
  ];
  const employees = [
    {
      id: "e1",
      name: "EXEMPLO Um",
      status: "active",
      gesId: "ges-1",
      gesName: "GES EXEMPLO",
      jobRoleTitle: "Op",
      admissionDate: "2020-01-10",
    },
    {
      id: "e2",
      name: "EXEMPLO Dois",
      status: "active",
      gesId: "ges-1",
      gesName: "GES EXEMPLO",
      jobRoleTitle: "Op",
      admissionDate: "2027-05-02",
    },
  ];
  const examsByEmployee = { e1: [{ performedAt: "2026-02-10", companyId: COMPANY }] };
  const proceduresByEmployee = {
    e1: [
      {
        procedureCode: "0281",
        otherDescription: null,
        performedAt: "2026-12-01",
        companyId: COMPANY,
      },
    ],
  };
  const schedule = buildNominalSchedule({
    companyId: COMPANY,
    today: "2027-03-01",
    cycle: { start: "2027-03-01", end: "2028-02-29" },
    employees,
    lastExamsByEmployee: examsByEmployee,
    lastProceduresByEmployee: proceduresByEmployee,
    planItems,
  });
  const actions = [
    {
      id: "periodic-clinical",
      examType: "periodic" as const,
      examScope: "clinical" as const,
    },
    {
      id: "periodic-comp",
      examType: "periodic" as const,
      examScope: "complementary" as const,
    },
  ];

  it("vencido antes do início vira herdado; recorrência numerada; sem ação = só no resumo", () => {
    const { targets, summary } = examTargetsFromNominal({
      schedule,
      planItems,
      employees,
      examsByEmployee,
      proceduresByEmployee,
      companyId: COMPANY,
      startMonth: "2027-03-01",
      actions,
    });
    const clinical = targets.find(
      (t) => t.employeeId === "e1" && t.procedureCode === "0295",
    )!;
    expect(clinical).toMatchObject({
      examType: "periodic",
      dueMonth: "2027-02-01",
      carriedOver: true,
      basis: "last_exam",
      basisDate: "2026-02-10",
      actionId: "periodic-clinical",
    });
    const audio = targets.filter(
      (t) => t.employeeId === "e1" && t.procedureCode === "0281",
    );
    expect(audio.map((t) => [t.dueMonth, t.occurrence])).toEqual([
      ["2027-06-01", 0],
      ["2027-12-01", 1],
    ]);
    // e2 sem exame: admissional previsto, mas não há ação de admissional nominal.
    expect(summary.withoutAction).toBeGreaterThan(0);
    expect(summary.onDemand).toBe(1);
    expect(JSON.stringify(targets)).not.toContain("EXEMPLO Um");
  });

  it("item do GES sem função e item com função para o mesmo procedimento: uma meta só, registrada no resumo", () => {
    const overlapping = [item({}), item({ jobRole: "Op", periodicityMonths: 6 })];
    const overlapSchedule = buildNominalSchedule({
      companyId: COMPANY,
      today: "2027-03-01",
      cycle: { start: "2027-03-01", end: "2028-02-29" },
      employees,
      lastExamsByEmployee: examsByEmployee,
      lastProceduresByEmployee: proceduresByEmployee,
      planItems: overlapping,
    });
    const { targets, summary } = examTargetsFromNominal({
      schedule: overlapSchedule,
      planItems: overlapping,
      employees,
      examsByEmployee,
      proceduresByEmployee,
      companyId: COMPANY,
      startMonth: "2027-03-01",
      actions,
    });
    const keys = targets.map((t) =>
      [
        t.employeeId,
        t.examType,
        t.procedureCode,
        t.otherDescription ?? "",
        t.occurrence,
      ].join("|"),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(summary.duplicates).toBeGreaterThan(0);
    expect(summary.targets).toBe(targets.length);
    // Mantém o mês mais cedo entre as linhas sobrepostas (periodicidade menor).
    const first = targets.find(
      (t) => t.employeeId === "e1" && t.procedureCode === "0295" && t.occurrence === 0,
    )!;
    expect(first.dueMonth).toBe("2026-08-01");
  });
});
