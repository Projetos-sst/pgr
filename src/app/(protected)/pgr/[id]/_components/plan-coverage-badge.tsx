import { PENDING_VALIDATION_LABEL } from "@/shared/domains/pgr/assessment-validation";
import {
  riskPlanStateLabel,
  type MeasureState,
  type RiskPlanState,
} from "@/shared/domains/pgr/pgr-consolidated";

import { STATUS_TONE_CLASSES } from "../../../_ui/status-badge";

export const STATE_CLASS: Record<MeasureState, string> = {
  without_plan: "bg-black/5 text-text-muted",
  planned: "bg-emerald-500/15 text-emerald-700",
  overdue: "bg-red-500/15 text-red-700",
};

export const COVERAGE_CLASS: Record<RiskPlanState, string> = {
  not_assessed: "bg-black/5 text-text-muted",
  no_measure: "bg-red-500/12 text-red-700",
  incomplete: "bg-amber-500/15 text-amber-800",
  covered: "bg-emerald-500/15 text-emerald-700",
  monitoring_only: STATUS_TONE_CLASSES.neutral,
  no_action_required: STATUS_TONE_CLASSES.neutral,
};

export function PlanCoverageBadge({
  state,
  pending = false,
}: {
  state: RiskPlanState;
  pending?: boolean;
}) {
  if (pending) {
    return (
      <span
        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${STATUS_TONE_CLASSES.amber}`}
      >
        {PENDING_VALIDATION_LABEL}
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${COVERAGE_CLASS[state]}`}
    >
      {riskPlanStateLabel(state)}
    </span>
  );
}
