/**
 * Slots e reprogramação (NOB-110, F5a §4.2): o programado original nunca muda; o mês atual é a
 * dobra das reprogramações ativas; anular a última volta ao mês anterior; ação acrescentada depois
 * da aprovação fica fora do denominador original. Dados fictícios.
 */
import {
  activeEvents,
  buildActionScheduleView,
  buildSlots,
  currentSlotMonth,
  voidableEventIds,
} from "@/shared/domains/medicine/action-schedule";
import {
  SAMPLE_CYCLE,
  sampleAction,
  sampleEvent,
  sampleFacts,
} from "../../../fixtures/action-schedule-samples";

describe("slots e reprogramação", () => {
  const action = sampleAction({ plannedMonths: ["2027-05-01"] });
  const ab = sampleEvent(action.id, {
    kind: "rescheduled",
    slotMonth: "2027-05-01",
    fromMonth: "2027-05-01",
    toMonth: "2027-06-01",
    reason: "Fornecedor sem agenda (EXEMPLO)",
  });
  const bc = sampleEvent(action.id, {
    kind: "rescheduled",
    slotMonth: "2027-05-01",
    fromMonth: "2027-06-01",
    toMonth: "2027-07-01",
    reason: "Férias coletivas (EXEMPLO)",
  });

  it("dobra A→B→C e mantém o original", () => {
    const [slot] = buildSlots(action, [ab, bc]);
    expect(slot.original).toBe("2027-05");
    expect(slot.current).toBe("2027-07");
    expect(slot.reschedules.map((r) => [r.from, r.to])).toEqual([
      ["2027-05", "2027-06"],
      ["2027-06", "2027-07"],
    ]);
    expect(action.plannedMonths).toEqual(["2027-05-01"]);
  });

  it("anular a última reprogramação volta ao mês B", () => {
    const voided = sampleEvent(action.id, {
      kind: "voided",
      voidsId: bc.id,
      reason: "Registro feito por engano (EXEMPLO)",
    });
    expect(activeEvents([ab, bc, voided]).map((e) => e.id)).toEqual([ab.id]);
    expect(currentSlotMonth(action, [ab, bc, voided], "2027-05")).toBe("2027-06");
  });

  it("ação acrescentada depois da aprovação entra só na programação atual", () => {
    const original = sampleAction({ plannedMonths: ["2027-04-01"] });
    const added = sampleAction({
      plannedMonths: ["2027-04-01"],
      addedAfterBaseline: true,
    });
    const view = buildActionScheduleView({
      cycle: SAMPLE_CYCLE,
      actions: [original, added],
      events: [],
      targets: [],
      facts: sampleFacts(),
      asOf: "2027-06-15",
    });
    const i1 = view.indicators.find((i) => i.key === "I1")!;
    const i3 = view.indicators.find((i) => i.key === "I3")!;
    expect(i1.denominator).toBe(1);
    expect(i3.denominator).toBe(2);
    expect(i3.apart.join(" ")).toContain("acrescentada");
  });

  it("grade mostra P* no mês novo e →MM/AA no mês de origem", () => {
    const view = buildActionScheduleView({
      cycle: SAMPLE_CYCLE,
      actions: [action],
      events: [ab],
      targets: [],
      facts: sampleFacts(),
      asOf: "2027-04-10",
    });
    const cells = Object.fromEntries(
      view.rows[0].cells.map((c) => [c.month, c.programmed]),
    );
    expect(cells["2027-05"]).toBe("→06/27");
    expect(cells["2027-06"]).toBe("P*");
    expect(view.rows[0].whenOriginal).toBe("05/27");
    expect(view.rows[0].whenCurrent).toBe("06/27");
  });
});

describe("registros anuláveis", () => {
  const action = sampleAction({ plannedMonths: ["2027-05-01", "2027-08-01"] });
  const resched = (slot: string, from: string, to: string) =>
    sampleEvent(action.id, {
      kind: "rescheduled",
      slotMonth: slot,
      fromMonth: from,
      toMonth: to,
      reason: "Reprogramação fictícia (EXEMPLO)",
    });

  it("só a última reprogramação ativa do mês é anulável; as outras do mesmo mês não", () => {
    const first = resched("2027-05-01", "2027-05-01", "2027-06-01");
    const second = resched("2027-05-01", "2027-06-01", "2027-07-01");
    const otherSlot = resched("2027-08-01", "2027-08-01", "2027-09-01");
    const note = sampleEvent(action.id, { kind: "note", reason: "Nota EXEMPLO" });
    const ids = voidableEventIds([first, second, otherSlot, note]);
    expect([...ids].sort()).toEqual([second.id, otherSlot.id, note.id].sort());
  });

  it("anulada a última, a anterior volta a ser anulável; registro anulado e a anulação não são", () => {
    const first = resched("2027-05-01", "2027-05-01", "2027-06-01");
    const second = resched("2027-05-01", "2027-06-01", "2027-07-01");
    const voided = sampleEvent(action.id, {
      kind: "voided",
      slotMonth: "2027-05-01",
      voidsId: second.id,
      reason: "Registrada por engano (EXEMPLO)",
    });
    const ids = voidableEventIds([first, second, voided]);
    expect([...ids]).toEqual([first.id]);
  });
});
