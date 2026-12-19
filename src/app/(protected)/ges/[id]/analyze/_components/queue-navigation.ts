import { withReturnTo } from "@/app/(protected)/_ui/return-to";
import {
  riskClassificationLabel,
  riskClassificationSchema,
} from "@/shared/domains/pgr/methodology";
import type {
  RiskAnalysisQueueItem,
  RiskAnalysisStep,
} from "@/shared/domains/pgr/risk-analysis-queue";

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

export function parseSavedStep(value: string | undefined): RiskAnalysisStep | null {
  if (value === "analysis" || value === "measures") return value;
  return null;
}

export function afterAnalysisHref(
  gesId: string,
  riskId: string,
  returnTo: string | null = null,
): string {
  return withReturnTo(
    `${analyzeHref(gesId, riskId)}&saved=analysis&prev=${riskId}&auto=1`,
    returnTo,
  );
}

export function withoutAutoHref(
  gesId: string,
  riskId: string,
  returnTo: string | null = null,
): string {
  return withReturnTo(
    `${analyzeHref(gesId, riskId)}&saved=analysis&prev=${riskId}`,
    returnTo,
  );
}

export function afterMeasuresHref(
  gesId: string,
  riskId: string,
  nextId: string | null,
  returnTo: string | null = null,
): string {
  const href = nextId
    ? `${analyzeHref(gesId, nextId)}&saved=measures&prev=${riskId}`
    : `/ges/${gesId}/analyze?saved=measures&prev=${riskId}`;
  return withReturnTo(href, returnTo);
}

export function skipTarget(
  gesId: string,
  nextId: string | null,
  returnTo: string | null = null,
): { href: string; label: string } {
  if (nextId)
    return {
      href: withReturnTo(analyzeHref(gesId, nextId), returnTo),
      label: "Pular este risco",
    };
  return {
    href: withReturnTo(`/ges/${gesId}/edit`, returnTo),
    label: "Continuar depois",
  };
}

export function manualMeasureHref(
  gesId: string,
  riskId: string,
  returnTo: string | null = null,
): string {
  const back = encodeURIComponent(withReturnTo(analyzeHref(gesId, riskId), returnTo));
  return `/risks/${riskId}/control-measures/new?returnTo=${back}`;
}

export type WizardSearch = {
  risk?: string;
  saved?: string;
  prev?: string;
  auto?: string;
  returnTo?: string;
};

export type WizardState = {
  item: RiskAnalysisQueueItem | undefined;
  nextId: string | null;
  saved: { step: RiskAnalysisStep; prevId: string } | null;
  autoMeasures: boolean;
};

export function resolveWizardState(
  queue: RiskAnalysisQueueItem[],
  search: WizardSearch,
): WizardState {
  const index = currentQueueIndex(queue, search.risk);
  const item = queue[index];
  const step = parseSavedStep(search.saved);
  return {
    item,
    nextId: item ? nextQueueId(queue, index) : null,
    saved: step && search.prev ? { step, prevId: search.prev } : null,
    autoMeasures:
      search.auto === "1" && item?.step === "measures" && search.prev === item.id,
  };
}
