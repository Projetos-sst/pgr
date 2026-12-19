/**
 * NOB-110, F5b (revisão independente): a visão do cronograma "na data de referência" não pode
 * enxergar o que aconteceu depois dela. Realização manual com data posterior, registros
 * (reprogramação, justificativa, cancelamento, realização, anulação) gravados depois da referência
 * e ação acrescentada depois dela ficam de fora: o anexo do relatório analítico é arquivado com
 * hash e não pode contar o que ainda não tinha acontecido no fim do período. Também: `asOf` futuro
 * é recusado e a nota "à parte" de desligados usa o mesmo recorte do denominador. Fictício.
 */
import {
  buildActionScheduleView,
  scheduleViewQuerySchema,
  type EventInput,
} from "@/shared/domains/medicine/action-schedule";
import { analyticalScheduleAnnex } from "@/shared/domains/medicine/action-schedule-documents";

import { cycleScenario } from "../../../fixtures/action-schedule-documents";

const REF = "2026-12-31";
// Ciclo de março/2026; ação 14 (manual, acrescentada) programada para 11/2026; ação 9 (palestras)
// com o 2º mês em 09/2026; ação 11 (kit) com o mês 07/2026 justificado.
const scenario = () => cycleScenario("2026-03");
const id = (n: number) => `cycle-2026-03-a${n}`;
const event = (
  over: Partial<EventInput> & Pick<EventInput, "id" | "kind">,
): EventInput => ({
  actionId: null,
  slotMonth: null,
  fromMonth: null,
  toMonth: null,
  performedOn: null,
  evidenceReference: null,
  reason: null,
  voidsId: null,
  recordedBy: "user-exemplo",
  recordedAt: "2027-01-20T13:00:00.000Z",
  ...over,
});

/** Registros feitos em janeiro/2027, depois da referência de 31/12/2026. */
const LATE: EventInput[] = [
  // Palestra de 11/2026 realizada (e registrada) em 20/01/2027.
  event({
    id: "late-1",
    kind: "performed",
    actionId: id(14),
    slotMonth: "2026-11-01",
    performedOn: "2027-01-20",
    evidenceReference: "Lista EXEMPLO tardia",
  }),
  // Palestra de 09/2026 realizada em 28/12/2026, mas registrada só em 05/01/2027.
  event({
    id: "late-2",
    kind: "performed",
    actionId: id(9),
    slotMonth: "2026-09-01",
    performedOn: "2026-12-28",
    evidenceReference: "Lista EXEMPLO registrada depois",
    recordedAt: "2027-01-05T12:00:00.000Z",
  }),
  // Elaboração do relatório analítico (01/2027 → 02/2027) reprogramada em janeiro.
  event({
    id: "late-3",
    kind: "rescheduled",
    actionId: id(12),
    slotMonth: "2027-01-01",
    fromMonth: "2027-01-01",
    toMonth: "2027-02-01",
    reason: "Reprogramação EXEMPLO de janeiro",
  }),
  // Justificativa da ação 11 anulada em janeiro: em 31/12 ela ainda valia.
  event({
    id: "late-4",
    kind: "voided",
    actionId: id(11),
    slotMonth: "2026-07-01",
    voidsId: "cycle-2026-03-e005",
    reason: "Anulação EXEMPLO de janeiro",
  }),
  // Apresentação do relatório (02/2027) cancelada em janeiro.
  event({
    id: "late-5",
    kind: "cancelled",
    actionId: id(13),
    slotMonth: "2027-02-01",
    reason: "Cancelamento EXEMPLO de janeiro",
  }),
];

function views() {
  const s = scenario();
  const before = buildActionScheduleView({ ...s, asOf: REF });
  const after = buildActionScheduleView({
    ...s,
    events: [...s.events, ...LATE],
    asOf: REF,
  });
  return { s, before, after };
}

describe("visão do cronograma na data de referência (revisão F5b)", () => {
  it("o que aconteceu depois da referência não muda linhas nem indicadores", () => {
    const { before, after } = views();
    expect(after.rows).toEqual(before.rows);
    expect(after.indicators).toEqual(before.indicators);
    // A palestra de 11/2026 segue atrasada (não "realizada com atraso") em 31/12/2026.
    const late = after.rows.find((r) => r.item === 14)!;
    expect(late.slots[0].realizedOn).toBeNull();
    expect(late.status).not.toBe("done_late");
  });

  it("com referência posterior, os mesmos registros passam a contar", () => {
    const s = scenario();
    const later = buildActionScheduleView({
      ...s,
      events: [...s.events, ...LATE],
      asOf: "2027-01-31",
    });
    const row = later.rows.find((r) => r.item === 14)!;
    expect(row.slots[0].realizedOn).toBe("2027-01-20");
    expect(row.status).toBe("done_late");
  });

  it("realização manual com data depois da referência não conta, mesmo registrada antes", () => {
    const s = scenario();
    const early = event({
      id: "early-record",
      kind: "performed",
      actionId: id(14),
      slotMonth: "2026-11-01",
      performedOn: "2027-01-10",
      evidenceReference: "Lista EXEMPLO",
      recordedAt: "2026-12-20T12:00:00.000Z",
    });
    const v = buildActionScheduleView({ ...s, events: [...s.events, early], asOf: REF });
    expect(v.rows.find((r) => r.item === 14)!.status).not.toBe("done_late");
  });

  it("anexo do relatório: realização de janeiro não aparece em I1/I3 nem na situação", () => {
    const { s, before } = views();
    const period = { periodStart: "2026-01-01", periodEnd: REF };
    const annex = (v: typeof before) =>
      analyticalScheduleAnnex({
        period,
        referenceDate: REF,
        views: [v],
        draftCycles: [],
      });
    const withLate = annex(
      buildActionScheduleView({ ...s, events: [...s.events, ...LATE], asOf: REF }),
    );
    expect(withLate).toEqual(annex(before));
    if (withLate.status !== "included") throw new Error("esperado anexo");
    const row = withLate.cycles[0].rows.find((r) => r.item === 14)!;
    expect(row.statusLabel).not.toMatch(/Realizado/);
    expect(row.realizedCells.join("")).not.toMatch(/R/);
  });

  it("nota de desligados (I4/I5) usa o mesmo recorte do denominador: meta futura fica fora", () => {
    const s = cycleScenario("2027-03");
    // Referência em 15/06/2027 (mês 3): a meta do desligado vence em 08/2027, depois dela.
    const v = buildActionScheduleView({ ...s, asOf: "2027-06-15" });
    const apart = (key: string) => v.indicators.find((i) => i.key === key)!.apart;
    expect(apart("I4")).toEqual([]);
    expect(apart("I5")).toEqual([]);
    // Em 15/10/2027 (mês 7) a meta já venceu: a nota aparece no I4.
    const later = buildActionScheduleView({ ...s, asOf: "2027-10-15" });
    expect(later.indicators.find((i) => i.key === "I4")!.apart).toEqual([
      "1 meta(s) de desligados antes do mês previsto, fora do denominador",
    ]);
  });

  it("ação acrescentada depois da referência fica de fora da visão", () => {
    const s = scenario();
    const late = event({ id: "late-added", kind: "action_added", actionId: id(14) });
    const events = [...s.events.filter((e) => e.kind !== "action_added"), late];
    const at = (asOf: string) =>
      buildActionScheduleView({ ...s, events, asOf }).rows.map((r) => r.item);
    expect(at(REF)).not.toContain(14);
    expect(at("2027-01-31")).toContain(14);
  });

  it("data de referência futura é recusada", () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const result = scheduleViewQuerySchema.safeParse({ asOf: tomorrow });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(/futura/);
    expect(scheduleViewQuerySchema.safeParse({ asOf: "2026-01-15" }).success).toBe(true);
    expect(scheduleViewQuerySchema.safeParse({}).success).toBe(true);
  });
});
