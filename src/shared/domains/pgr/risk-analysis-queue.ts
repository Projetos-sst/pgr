import type { GesRiskItem } from "./ges-risks";
import type { RiskPlanCoverage } from "./plan-coverage";
import { AI_CONTROL_MEASURE_KIND } from "./ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "./ai-risk-assessment-fill";

export type RiskAnalysisStep = "analysis" | "measures";

export function riskAnalysisStep(coverage: RiskPlanCoverage): RiskAnalysisStep | null {
  if (coverage === "not_assessed") return "analysis";
  if (coverage === "no_measure") return "measures";
  return null;
}

export type RiskAnalysisQueueItem = GesRiskItem & { step: RiskAnalysisStep };

export function buildAnalysisQueue(items: GesRiskItem[]): RiskAnalysisQueueItem[] {
  const queue: RiskAnalysisQueueItem[] = [];
  for (const item of items) {
    const step = riskAnalysisStep(item.coverage);
    if (step !== null) queue.push({ ...item, step });
  }
  return queue.reverse();
}

export type AiQuotaKindStatus = { kind: string; used: number; limit: number | null };

export type AiQuotaKindEstimate = {
  kind: string;
  needed: number;
  remaining: number | null;
  enough: boolean;
};

export type AiQuotaEstimate = [AiQuotaKindEstimate, AiQuotaKindEstimate];

function estimateKind(
  kind: string,
  needed: number,
  statuses: AiQuotaKindStatus[],
): AiQuotaKindEstimate {
  const status = statuses.find((s) => s.kind === kind);
  if (!status || status.limit === null) {
    return { kind, needed, remaining: null, enough: true };
  }
  const remaining = Math.max(0, status.limit - status.used);
  return { kind, needed, remaining, enough: needed <= remaining };
}

export function estimateAiQuotaUse(
  queue: RiskAnalysisQueueItem[],
  statuses: AiQuotaKindStatus[],
): AiQuotaEstimate {
  const analysisNeeded = queue.filter((item) => item.step === "analysis").length;
  return [
    estimateKind(AI_RISK_ASSESSMENT_FILL_KIND, analysisNeeded, statuses),
    estimateKind(AI_CONTROL_MEASURE_KIND, queue.length, statuses),
  ];
}
