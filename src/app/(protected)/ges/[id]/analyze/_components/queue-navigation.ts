import type { RiskAnalysisQueueItem } from "@/shared/domains/pgr/risk-analysis-queue";

export function currentQueueIndex(
  queue: RiskAnalysisQueueItem[],
  requestedId: string | undefined,
): number {
  const found = queue.findIndex((item) => item.id === requestedId);
  return found === -1 ? 0 : found;
}

export function nextQueueId(
  queue: RiskAnalysisQueueItem[],
  currentIndex: number,
): string | null {
  const after =
    queue[currentIndex + 1] ?? queue.find((_, index) => index !== currentIndex);
  return after?.id ?? null;
}

export function analyzeHref(gesId: string, riskId: string): string {
  return `/ges/${gesId}/analyze?risk=${riskId}`;
}

export function manualMeasureHref(gesId: string, riskId: string): string {
  const returnTo = encodeURIComponent(analyzeHref(gesId, riskId));
  return `/risks/${riskId}/control-measures/new?returnTo=${returnTo}`;
}
