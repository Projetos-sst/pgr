import { parseArgs } from "node:util";

import { AGENT_KEYS, SCENARIO_KEYS, type AgentKey, type ScenarioKey } from "./types";
import { isFreeModelId } from "./quota";

export type CliCommand =
  | {
      name: "run";
      models: string[];
      scenarios: ScenarioKey[] | null;
      agents: AgentKey[] | null;
      maxCalls: number | null;
    }
  | { name: "report" }
  | { name: "blind"; seed: number | null };

export type CliParse = { ok: true; command: CliCommand } | { ok: false; error: string };

function splitList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function pickKeys<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  label: string,
): { ok: true; keys: T[] | null } | { ok: false; error: string } {
  const items = splitList(raw);
  if (items.length === 0) return { ok: true, keys: null };
  const keys: T[] = [];
  for (const item of items) {
    const match = allowed.find((key) => key === item);
    if (match === undefined) {
      return {
        ok: false,
        error: `Valor inválido em --${label}: "${item}". Valores aceitos: ${allowed.join(", ")}.`,
      };
    }
    keys.push(match);
  }
  return { ok: true, keys };
}

function parsePositiveInt(raw: string | undefined, label: string) {
  if (raw === undefined) return { ok: true as const, value: null };
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    return {
      ok: false as const,
      error: `--${label} deve ser um inteiro maior ou igual a zero.`,
    };
  }
  return { ok: true as const, value };
}

export const USAGE = [
  "Uso: npm run ai:benchmark -- <run|report|blind> [opções]",
  "  run     --models a/x:free,b/y:free [--scenarios vibracao,ruido] [--agents risk-suggestion] [--max-calls 10]",
  "  report  tabela Markdown por modelo",
  "  blind   [--seed 42] amostras embaralhadas e gabarito separado",
].join("\n");

export function parseCli(argv: readonly string[]): CliParse {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        models: { type: "string" },
        scenarios: { type: "string" },
        agents: { type: "string" },
        "max-calls": { type: "string" },
        seed: { type: "string" },
      },
    });
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Argumentos inválidos.",
    };
  }

  const name = parsed.positionals[0];
  const values = parsed.values;

  if (name === "report") return { ok: true, command: { name: "report" } };

  if (name === "blind") {
    const seed = parsePositiveInt(values.seed, "seed");
    if (!seed.ok) return seed;
    return { ok: true, command: { name: "blind", seed: seed.value } };
  }

  if (name === "run") {
    const models = splitList(values.models);
    if (models.length === 0) {
      return { ok: false, error: "Informe ao menos um modelo em --models." };
    }
    const paid = models.filter((model) => !isFreeModelId(model));
    if (paid.length > 0) {
      return {
        ok: false,
        error: `Só modelo gratuito, com id terminado em :free. Recusado: ${paid.join(", ")}.`,
      };
    }
    const scenarios = pickKeys(values.scenarios, SCENARIO_KEYS, "scenarios");
    if (!scenarios.ok) return scenarios;
    const agents = pickKeys(values.agents, AGENT_KEYS, "agents");
    if (!agents.ok) return agents;
    const maxCalls = parsePositiveInt(values["max-calls"], "max-calls");
    if (!maxCalls.ok) return maxCalls;
    return {
      ok: true,
      command: {
        name: "run",
        models: [...new Set(models)],
        scenarios: scenarios.keys,
        agents: agents.keys,
        maxCalls: maxCalls.value,
      },
    };
  }

  return { ok: false, error: "Subcomando desconhecido. Use run, report ou blind." };
}
