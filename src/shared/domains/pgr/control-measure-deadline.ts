import { formatCivilDate } from "@/shared/dates";
import type { RiskClassification } from "./methodology";

const MEASURE_DEADLINE_DAYS: Record<RiskClassification, number | null> = {
  intolerable: 0,
  substantial: 30,
  moderate: 90,
  tolerable: null,
  trivial: null,
};

const MEASURE_REVIEW_DAYS: Record<RiskClassification, number | null> = {
  intolerable: null,
  substantial: null,
  moderate: null,
  tolerable: 180,
  trivial: null,
};

const DEADLINE_HINTS: Record<RiskClassification, string> = {
  intolerable: "Risco intolerável: ação imediata (prazo padrão do sistema).",
  substantial: "Prazo padrão do sistema: 30 dias.",
  moderate: "Prazo padrão do sistema: 90 dias.",
  tolerable: "Risco tolerável: não exige controle novo; revise em até 180 dias.",
  trivial: "Risco trivial: sem prazo. O risco continua no inventário.",
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function measureDeadlineDays(
  classification: RiskClassification | null,
): number | null {
  return classification === null ? null : MEASURE_DEADLINE_DAYS[classification];
}

export function measureReviewDays(
  classification: RiskClassification | null,
): number | null {
  return classification === null ? null : MEASURE_REVIEW_DAYS[classification];
}

export function deadlineHint(classification: RiskClassification | null): string | null {
  return classification === null ? null : DEADLINE_HINTS[classification];
}

export function suggestMeasureDeadline(
  classification: RiskClassification | null,
  today: string,
): string | null {
  if (classification === null) return null;
  const days = MEASURE_DEADLINE_DAYS[classification];
  if (days === null) return null;
  const base = new Date(`${today}T00:00:00Z`).getTime();
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

export function measureReviewDate(
  classification: RiskClassification | null,
  assessedAt: string | null | undefined,
): string | null {
  const days = measureReviewDays(classification);
  if (days === null || !assessedAt) return null;
  const base = new Date(`${assessedAt.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(base)) return null;
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10);
}

export function measureReviewText(
  classification: RiskClassification | null,
  assessedAt: string | null | undefined,
): string | null {
  const date = measureReviewDate(classification, assessedAt);
  if (!date) return null;
  return `Revisar o risco até ${formatCivilDate(date, "br")} (180 dias da avaliação, sem ação obrigatória).`;
}

export const DEADLINE_JUSTIFICATION_MESSAGE =
  "Informe a justificativa da troca ou da remoção do prazo.";

type DeadlineJustificationInput = {
  submitted: string | null | undefined;
  suggested: string | null | undefined;
  stored: string | null | undefined;
  isUpdate: boolean;
};

export function deadlineNeedsJustification({
  submitted,
  suggested,
  stored,
  isUpdate,
}: DeadlineJustificationInput): boolean {
  if (!submitted) return isUpdate ? Boolean(stored) : Boolean(suggested);
  if (isUpdate && stored) return submitted !== stored;
  return Boolean(suggested) && submitted !== suggested;
}
