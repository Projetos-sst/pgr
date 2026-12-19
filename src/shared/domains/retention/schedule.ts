import { z } from "zod";

import { addDays, addMonths } from "@/shared/domains/medicine/nr7-schedule-rules";
import { optionalIsoDate } from "@/shared/domains/pgr/form-fields";

import {
  HEALTH_RECORDS_FLOOR_MONTHS,
  HEALTH_RECORDS_STARTING_POINT,
  healthRecordsTermMeetsFloor,
  type RetentionCategory,
  type RetentionCategoryTerm,
  type RetentionPolicyState,
  type RetentionStartingPoint,
} from "./policy";

export type RetentionMarkers = Partial<Record<RetentionStartingPoint, string>>;

export const retentionMarkersSchema = z.object({
  contract_end: optionalIsoDate,
  company_closure: optionalIsoDate,
  document_issue: optionalIsoDate,
  employee_termination: optionalIsoDate,
});

export type RetentionScheduleRow = {
  category: RetentionCategory;
  startingPoint: RetentionStartingPoint;
  retentionMonths: number;
  startedOn: string | null;
  eligibleOn: string | null;
  notices: { daysBefore: number; on: string }[];
};

export type DiscardGate =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "policy_not_approved"
        | "starting_point_unknown"
        | "retention_period_running"
        | "below_normative_floor";
    };

/**
 * Prazo efetivo da categoria (NOB-110, F2a, D2.11): registros de saúde nunca ficam abaixo do piso
 * (240 meses a partir do desligamento, NR-7 7.6.1.1), mesmo numa versão legada gravada abaixo dele.
 */
export function effectiveRetentionTerm(
  term: RetentionCategoryTerm,
): RetentionCategoryTerm {
  if (term.category !== "health_records" || healthRecordsTermMeetsFloor(term))
    return term;
  return {
    ...term,
    retentionMonths: Math.max(term.retentionMonths, HEALTH_RECORDS_FLOOR_MONTHS),
    startingPoint: HEALTH_RECORDS_STARTING_POINT,
  };
}

function scheduleRow(
  term: RetentionCategoryTerm,
  noticeDaysBefore: readonly number[],
  markers: RetentionMarkers,
): RetentionScheduleRow {
  const startedOn = markers[term.startingPoint] ?? null;
  const eligibleOn = startedOn ? addMonths(startedOn, term.retentionMonths) : null;
  return {
    ...term,
    startedOn,
    eligibleOn,
    notices: eligibleOn
      ? noticeDaysBefore.map((daysBefore) => ({
          daysBefore,
          on: addDays(eligibleOn, -daysBefore),
        }))
      : [],
  };
}

export function computeRetentionSchedule(
  terms: {
    categories: readonly RetentionCategoryTerm[];
    noticeDaysBefore: readonly number[];
  },
  markers: RetentionMarkers,
): RetentionScheduleRow[] {
  return terms.categories.map((term) =>
    scheduleRow(effectiveRetentionTerm(term), terms.noticeDaysBefore, markers),
  );
}

export function discardGate(
  state: RetentionPolicyState,
  row: Pick<RetentionScheduleRow, "eligibleOn"> & { category?: RetentionCategory },
  today: string,
): DiscardGate {
  if (state.status !== "approved")
    return { allowed: false, reason: "policy_not_approved" };
  if (state.healthRecordsBelowFloor && row.category === "health_records")
    return { allowed: false, reason: "below_normative_floor" };
  if (!row.eligibleOn) return { allowed: false, reason: "starting_point_unknown" };
  if (today < row.eligibleOn)
    return { allowed: false, reason: "retention_period_running" };
  return { allowed: true };
}

export const DISCARD_BLOCK_LABELS: Record<
  Exclude<DiscardGate, { allowed: true }>["reason"],
  string
> = {
  policy_not_approved: "Bloqueado: não há política de guarda aprovada.",
  starting_point_unknown: "Bloqueado: marco inicial não informado.",
  retention_period_running: "Bloqueado: o prazo de guarda ainda não terminou.",
  below_normative_floor:
    "Bloqueado: a versão aprovada tem registros de saúde abaixo do piso normativo (240 meses após o desligamento, NR-7 7.6.1.1). Aprove uma nova versão.",
};

export function discardGateLabel(gate: DiscardGate): string {
  return gate.allowed
    ? "Prazo cumprido. O descarte continua manual e depende da autorização registrada na política."
    : DISCARD_BLOCK_LABELS[gate.reason];
}
