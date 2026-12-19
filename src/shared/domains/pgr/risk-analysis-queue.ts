import type { GesRiskItem } from "./ges-risks";
import type { RiskPlanCoverage } from "./plan-coverage";

export type RiskAnalysisStep = "analysis" | "measures";

export function riskAnalysisStep(coverage: RiskPlanCoverage): RiskAnalysisStep | null {
  if (coverage === "not_assessed") return "analysis";
  if (coverage === "no_measure" || coverage === "incomplete") return "measures";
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

export type AiQuotaStatuses = [AiQuotaKindStatus, AiQuotaKindStatus];

export type AiQuotaKindEstimate = {
  kind: string;
  needed: number;
  remaining: number | null;
  enough: boolean;
};

export type AiQuotaEstimate = [AiQuotaKindEstimate, AiQuotaKindEstimate];

function estimateKind(status: AiQuotaKindStatus, needed: number): AiQuotaKindEstimate {
  if (status.limit === null) {
    return { kind: status.kind, needed, remaining: null, enough: true };
  }
  const remaining = Math.max(0, status.limit - status.used);
  return { kind: status.kind, needed, remaining, enough: needed <= remaining };
}

export function estimateAiQuotaUse(
  queue: RiskAnalysisQueueItem[],
  [fill, measures]: AiQuotaStatuses,
): AiQuotaEstimate {
  const analysisNeeded = queue.filter((item) => item.step === "analysis").length;
  return [estimateKind(fill, analysisNeeded), estimateKind(measures, queue.length)];
}
