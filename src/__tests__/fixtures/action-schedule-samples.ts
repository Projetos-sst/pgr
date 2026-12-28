/**
 * Fixtures puras do cronograma anual de ações do PCMSO (NOB-110, F5a). Dados 100 % fictícios,
 * marcados "EXEMPLO"; nada lido do banco.
 */
import {
  EMPTY_FACTS,
  type ActionInput,
  type CycleInput,
  type EventInput,
  type ScheduleFacts,
  type TargetInput,
} from "@/shared/domains/medicine/action-schedule";

export const SAMPLE_CYCLE: CycleInput = {
  id: "cycle-1",
  startMonth: "2027-03-01",
  endMonth: "2028-02-01",
  status: "baselined",
  baselinedAt: "2027-02-20T12:00:00.000Z",
  closedAt: null,
  baselineSha256: "a".repeat(64),
};

let seq = 0;
export function sampleAction(over: Partial<ActionInput> = {}): ActionInput {
  seq += 1;
  return {
    id: `action-${seq}`,
    itemNumber: seq,
    category: "educational",
    sourceKind: "manual",
    examType: null,
    examScope: null,
    healthCampaignId: null,
    what: "EXEMPLO ação educativa",
    who: "EXEMPLO equipe",
    how: "EXEMPLO palestra",
    where: "EXEMPLO refeitório",
    why: "EXEMPLO promoção da saúde",
    responsibleUserId: null,
    plannedMonths: ["2027-05-01"],
    addedAfterBaseline: false,
    notes: null,
    ...over,
  };
}

let evSeq = 0;
export function sampleEvent(
  actionId: string,
  over: Partial<EventInput> & Pick<EventInput, "kind">,
): EventInput {
  evSeq += 1;
  return {
    id: `event-${String(evSeq).padStart(4, "0")}`,
    actionId,
    slotMonth: null,
    fromMonth: null,
    toMonth: null,
    performedOn: null,
    evidenceReference: null,
    reason: null,
    voidsId: null,
    recordedBy: "user-exemplo",
    recordedAt: `2027-01-01T00:00:${String(evSeq % 60).padStart(2, "0")}.${String(evSeq).padStart(3, "0")}Z`,
    ...over,
  };
}

let tSeq = 0;
export function sampleTarget(over: Partial<TargetInput> = {}): TargetInput {
  tSeq += 1;
  return {
    id: `target-${tSeq}`,
    actionId: "exam-action",
    employeeId: "emp-1",
    examType: "periodic",
    procedureCode: "0295",
    otherDescription: null,
    occurrence: 0,
    dueMonth: "2027-04-01",
    basis: "last_exam",
    basisDate: "2026-04-10",
    carriedOver: false,
    ...over,
  };
}

export function sampleFacts(over: Partial<ScheduleFacts> = {}): ScheduleFacts {
  return { ...EMPTY_FACTS, ...over };
}
