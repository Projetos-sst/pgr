/**
 * Indicadores do cronograma anual (NOB-110, F5a §4.7): numerador, denominador e nome do
 * denominador sempre escritos; denominador zero = "não se aplica"; cancelados, desligados e
 * acrescentados à parte; sob demanda sem percentual; pendências com nome só aqui. Dados fictícios.
 */
import {
  buildActionScheduleView,
  buildPending,
  formatIndicator,
  matchExamTargets,
  pendingCsv,
} from "@/shared/domains/medicine/action-schedule";
import {
  SAMPLE_CYCLE,
  sampleAction,
  sampleEvent,
  sampleFacts,
  sampleTarget,
} from "../../../fixtures/action-schedule-samples";

describe("formato do indicador", () => {
  it("x % (n ÷ d, sobre <denominador>)", () => {
    expect(formatIndicator(1, 3, "ações programadas", "2027-06").text).toBe(
      "33,3 % (1 ÷ 3, sobre ações programadas)",
    );
  });
  it("denominador zero → não se aplica, nunca zero", () => {
    expect(formatIndicator(0, 0, "x", "2027-06")).toEqual({
      percent: null,
      text: "não se aplica (nada programado até 06/2027)",
    });
  });
});

describe("indicadores do ciclo", () => {
  const done = sampleAction({ plannedMonths: ["2027-03-01"] });
  const late = sampleAction({ plannedMonths: ["2027-04-01"] });
  const cancelled = sampleAction({ plannedMonths: ["2027-04-01"] });
  const moved = sampleAction({ plannedMonths: ["2027-05-01"] });
  const exams = sampleAction({
    id: "exam-action",
    category: "occupational_exams",
    sourceKind: "nominal_exams",
    examType: "periodic",
    examScope: "clinical",
    plannedMonths: [],
  });
  const events = [
    sampleEvent(done.id, {
      kind: "performed",
      slotMonth: "2027-03-01",
      performedOn: "2027-03-15",
      evidenceReference: "Lista EXEMPLO",
    }),
    sampleEvent(late.id, {
      kind: "performed",
      slotMonth: "2027-04-01",
      performedOn: "2027-05-02",
      evidenceReference: "Lista EXEMPLO",
    }),
    sampleEvent(cancelled.id, {
      kind: "cancelled",
      slotMonth: "2027-04-01",
      reason: "Empresa suspendeu a ação (EXEMPLO)",
    }),
    sampleEvent(moved.id, {
      kind: "rescheduled",
      slotMonth: "2027-05-01",
      fromMonth: "2027-05-01",
      toMonth: "2027-08-01",
      reason: "Reforma no refeitório (EXEMPLO)",
    }),
  ];
  const targets = [
    sampleTarget({
      id: "t-ok",
      employeeId: "e1",
      dueMonth: "2027-04-01",
      basisDate: "2026-04-01",
    }),
    sampleTarget({
      id: "t-miss",
      employeeId: "e2",
      dueMonth: "2027-04-01",
      basisDate: "2026-04-01",
    }),
    sampleTarget({
      id: "t-gone",
      employeeId: "e3",
      dueMonth: "2027-05-01",
      basisDate: "2026-05-01",
    }),
    sampleTarget({
      id: "t-old",
      employeeId: "e4",
      dueMonth: "2027-01-01",
      carriedOver: true,
      basisDate: "2026-01-01",
    }),
  ];
  const facts = sampleFacts({
    exams: [{ employeeId: "e1", examType: "periodic", performedAt: "2027-04-10" }],
    employees: [
      { id: "e1", status: "active", dismissalDate: null },
      { id: "e2", status: "on_leave", dismissalDate: null },
      { id: "e3", status: "dismissed", dismissalDate: "2027-04-02" },
      { id: "e4", status: "active", dismissalDate: null },
    ],
  });
  const view = buildActionScheduleView({
    cycle: SAMPLE_CYCLE,
    actions: [done, late, cancelled, moved, exams],
    events,
    targets,
    facts,
    asOf: "2027-06-10",
  });
  const ind = Object.fromEntries(view.indicators.map((i) => [i.key, i]));

  it("I1 e I2 sobre a programação original, sem cancelados (listados à parte)", () => {
    expect(ind.I1).toMatchObject({ numerator: 2, denominator: 3 });
    expect(ind.I1.text).toContain("(2 ÷ 3, sobre ações da programação original");
    expect(ind.I1.apart.join(" ")).toContain("1 slot(s) cancelado(s)");
    expect(ind.I2).toMatchObject({ numerator: 1, denominator: 3 });
  });

  it("I3 sobre a programação atual (reprogramado para agosto sai até junho)", () => {
    expect(ind.I3).toMatchObject({ numerator: 2, denominator: 2 });
  });

  it("I4 sem herdados e sem desligados; I6 herdados à parte", () => {
    expect(ind.I4).toMatchObject({ numerator: 1, denominator: 2 });
    expect(ind.I4.apart.join(" ")).toContain("desligados");
    expect(ind.I6).toMatchObject({ numerator: 0, denominator: 1 });
    expect(ind.I5.text).toBe("não se aplica (nada programado até 06/2027)");
  });

  it("I8 e I9 são contagens, sem percentual", () => {
    expect(ind.I8).toMatchObject({ percent: null, denominator: null });
    expect(ind.I9.text).toContain("1 ação(ões) reprogramada(s)");
    expect(ind.I9.text).toContain("deslocamento médio de 3");
  });

  it("indicadores nunca levam nome; pendências com nome só na lista nominal", () => {
    expect(JSON.stringify(view)).not.toContain("EXEMPLO Dois");
    const pending = buildPending({
      view,
      targets,
      match: matchExamTargets(targets, facts, view.asOf),
      employees: facts.employees,
      people: { e2: { name: "EXEMPLO Dois", functionAndGes: "Op · GES" } },
      onDemand: [],
    });
    const examPending = pending.filter((p) => p.kind === "exam_target");
    expect(examPending.map((p) => p.employeeId)).toEqual(["e4", "e2"]);
    expect(examPending.find((p) => p.employeeId === "e2")!.detail).toContain("Afastado");
    const csv = pendingCsv(pending);
    expect(csv.startsWith("﻿Tipo;Prazo")).toBe(true);
    expect(csv).toContain("EXEMPLO Dois");
  });

  it("CSV protege contra fórmula", () => {
    const csv = pendingCsv([
      {
        kind: "dismissal",
        deadline: null,
        deadlineLabel: "sem data conhecida",
        actionItem: null,
        what: "=HYPERLINK()",
        employeeId: "x",
        worker: "+nome",
        functionAndGes: null,
        exam: null,
        justified: false,
        detail: "-",
      },
    ]);
    expect(csv).toContain("'=HYPERLINK()");
    expect(csv).toContain("'+nome");
  });

  it("rascunho: indicadores da programação original não se aplicam", () => {
    const draft = buildActionScheduleView({
      cycle: {
        ...SAMPLE_CYCLE,
        status: "draft",
        baselinedAt: null,
        baselineSha256: null,
      },
      actions: [done],
      events: [],
      targets: [],
      facts: sampleFacts(),
      asOf: "2027-06-10",
    });
    expect(draft.indicators[0].text).toBe("não se aplica (programação não aprovada)");
    expect(draft.warnings[0]).toContain("não aprovada");
  });
});
