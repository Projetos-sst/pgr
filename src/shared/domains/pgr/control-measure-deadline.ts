import type { RiskClassification } from "./methodology";

const MEASURE_DEADLINE_DAYS: Record<RiskClassification, number | null> = {
  intolerable: 7,
  substantial: 30,
  moderate: 90,
  tolerable: 180,
  trivial: null,
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function measureDeadlineDays(
  classification: RiskClassification | null,
): number | null {
  return classification === null ? null : MEASURE_DEADLINE_DAYS[classification];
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
