import {
  riskClassificationLabel,
  riskClassificationSchema,
} from "@/shared/domains/pgr/methodology";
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

export function riskTitle(hazard: string | null, description: string): string {
  const title = hazard?.trim();
  return title ? title : description;
}

export function analysisSavedMessage(title: string, result: string | null): string {
  const parsed = riskClassificationSchema.safeParse(result);
  if (!parsed.success) return `Análise de ${title} salva. Agora, as medidas.`;
  return `Análise de ${title} salva: ${riskClassificationLabel(parsed.data)}. Agora, as medidas.`;
}

export function measuresSavedMessage(title: string, nextTitle: string | null): string {
  const saved = `Medidas de ${title} salvas.`;
  return nextTitle ? `${saved} Próximo: ${nextTitle}.` : saved;
}

export function analyzeHref(gesId: string, riskId: string): string {
  return `/ges/${gesId}/analyze?risk=${riskId}`;
}

export type SavedStep = "analysis" | "measures";

export function parseSavedStep(value: string | undefined): SavedStep | null {
  if (value === "analysis" || value === "measures") return value;
  return null;
}

export function afterAnalysisHref(gesId: string, riskId: string): string {
  return `${analyzeHref(gesId, riskId)}&saved=analysis&prev=${riskId}&auto=1`;
}

export function withoutAutoHref(gesId: string, riskId: string): string {
  return `${analyzeHref(gesId, riskId)}&saved=analysis&prev=${riskId}`;
}

export function afterMeasuresHref(
  gesId: string,
  riskId: string,
  nextId: string | null,
): string {
  if (nextId) return `${analyzeHref(gesId, nextId)}&saved=measures&prev=${riskId}`;
  return `/ges/${gesId}/analyze?saved=measures&prev=${riskId}`;
}

export function manualMeasureHref(gesId: string, riskId: string): string {
  const returnTo = encodeURIComponent(analyzeHref(gesId, riskId));
  return `/risks/${riskId}/control-measures/new?returnTo=${returnTo}`;
}
