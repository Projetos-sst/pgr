import type { AgentKey, BenchCase, ScenarioKey } from "./types";

export type ScheduledCall = { model: string; benchCase: BenchCase };

export function filterCases(
  cases: readonly BenchCase[],
  scenarios: readonly ScenarioKey[] | null,
  agents: readonly AgentKey[] | null,
): BenchCase[] {
  return cases.filter(
    (c) =>
      (scenarios === null || scenarios.includes(c.scenario)) &&
      (agents === null || agents.includes(c.agent)),
  );
}

export function buildSchedule(input: {
  models: readonly string[];
  cases: readonly BenchCase[];
  round: number;
  maxCalls: number | null;
}): ScheduledCall[] {
  const { models, cases, round, maxCalls } = input;
  if (cases.length === 0 || models.length === 0) return [];
  const offset = (Math.max(round, 1) - 1) % cases.length;
  const rotated = [...cases.slice(offset), ...cases.slice(0, offset)];
  const calls = rotated.flatMap((benchCase) =>
    models.map((model): ScheduledCall => ({ model, benchCase })),
  );
  return maxCalls === null ? calls : calls.slice(0, Math.max(0, maxCalls));
}
