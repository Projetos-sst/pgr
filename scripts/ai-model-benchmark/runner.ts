import type { MastraAiService } from "@/shared/integrations/agents/core/mastra-ai-service";
import type { SstAgent } from "@/shared/integrations/agents/core/sst-agent";
import { controlMeasureAgent } from "@/shared/integrations/agents/control-measure/agent";
import { riskAssessmentAgent } from "@/shared/integrations/agents/risk-assessment/agent";
import { riskSuggestionAgent } from "@/shared/integrations/agents/risk-suggestion/agent";

import { BENCH_CASES } from "./cases";
import { countRawItems, countValidItems, evaluate } from "./evaluate";
import { createFetchGuard } from "./fetch-guard";
import type { Ledger } from "./ledger";
import { fetchCatalogPricing, fetchKeyQuota, vetModel, type FetchFn } from "./openrouter";
import { allowedTotalForDay, availableCalls, MIN_INTERVAL_MS } from "./quota";
import { redactSecrets, redactValue } from "./redact";
import { buildSchedule, filterCases } from "./schedule";
import { appendRow, nextRound } from "./store";
import type { AgentKey, BenchCase, Observation, ResultRow, ScenarioKey } from "./types";
import { utcDay } from "./util";

export type RunOptions = {
  models: readonly string[];
  scenarios: readonly ScenarioKey[] | null;
  agents: readonly AgentKey[] | null;
  maxCalls: number | null;
};

export type RunDeps = {
  apiKey: string;
  env: NodeJS.ProcessEnv;
  baseFetch: typeof fetch;
  createService: () => Pick<MastraAiService, "run">;
  dataDir: string;
  ledger: Ledger;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
  minIntervalMs?: number;
};

export type RunSummary = {
  round: number;
  executed: number;
  stoppedBy: "concluido" | "teto" | "conta" | "modelo" | "sem-saldo" | "sem-modelos";
};

type Capture = { parseCalled: boolean; raw: unknown; parsed: unknown };

const TIMEOUT_MS: Record<AgentKey, number> = {
  "risk-suggestion": riskSuggestionAgent.timeoutMs,
  "risk-assessment": riskAssessmentAgent.timeoutMs,
  "control-measure": controlMeasureAgent.timeoutMs,
};

const MODEL_ENV_KEYS = [
  "AI_SUGGESTION_MODEL",
  "AI_FALLBACK_MODELS",
  "AI_MAX_RETRIES_PER_MODEL",
] as const;

function captureRaw<TInput, TRaw, TOutput>(
  agent: SstAgent<TInput, TRaw, TOutput>,
  capture: Capture,
): SstAgent<TInput, TRaw, TOutput> {
  const derived: SstAgent<TInput, TRaw, TOutput> = Object.create(agent);
  Object.defineProperty(derived, "parseOutput", {
    value: (raw: TRaw): TOutput => {
      capture.parseCalled = true;
      capture.raw = raw;
      const parsed = agent.parseOutput(raw);
      capture.parsed = parsed;
      return parsed;
    },
  });
  return derived;
}

function runAgent(
  service: Pick<MastraAiService, "run">,
  benchCase: BenchCase,
  capture: Capture,
): Promise<unknown> {
  switch (benchCase.agent) {
    case "risk-suggestion":
      return service.run(captureRaw(riskSuggestionAgent, capture), benchCase.input);
    case "risk-assessment":
      return service.run(captureRaw(riskAssessmentAgent, capture), benchCase.input);
    case "control-measure":
      return service.run(captureRaw(controlMeasureAgent, capture), benchCase.input);
  }
}

function applyModelEnv(env: NodeJS.ProcessEnv, model: string): () => void {
  const previous = MODEL_ENV_KEYS.map((key) => [key, env[key]] as const);
  env.AI_SUGGESTION_MODEL = model;
  env.AI_FALLBACK_MODELS = model;
  env.AI_MAX_RETRIES_PER_MODEL = "0";
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete env[key];
      else env[key] = value;
    }
  };
}

export function redactConsole(secrets: () => string[]): () => void {
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args: unknown[]) => {
    originalError(...args.map((arg) => redactValue(arg, secrets())));
  };
  console.warn = (...args: unknown[]) => {
    originalWarn(...args.map((arg) => redactValue(arg, secrets())));
  };
  return () => {
    console.error = originalError;
    console.warn = originalWarn;
  };
}

function sanitizeOutput(output: unknown, secrets: readonly string[]): unknown {
  if (output === null || output === undefined) return null;
  try {
    const text = JSON.stringify(output);
    if (text === undefined) return null;
    const parsed: unknown = JSON.parse(redactSecrets(text, secrets));
    return parsed;
  } catch {
    return null;
  }
}

export async function runBenchmark(
  options: RunOptions,
  deps: RunDeps,
): Promise<RunSummary> {
  const secrets = () => [deps.apiKey];
  const log = (line: string) => deps.log(redactSecrets(line, secrets()));
  const baseFetch: FetchFn = (input, init) => deps.baseFetch(input, init);

  const cases = filterCases(BENCH_CASES, options.scenarios, options.agents);
  if (cases.length === 0) {
    log("Nenhum caso corresponde aos filtros de cenário e agente informados.");
    return { round: 0, executed: 0, stoppedBy: "sem-modelos" };
  }

  const quota = await fetchKeyQuota(deps.apiKey, baseFetch);
  const startDay = utcDay(new Date(deps.now()));
  const usedAtStart = deps.ledger.count(startDay);
  const available = availableCalls(quota, usedAtStart);
  log(
    `Cota: usadas pela conta=${quota.used ?? "?"}, limite=${quota.limit ?? "?"}, restantes=${quota.remaining ?? "?"}; já usadas hoje pelo benchmark=${usedAtStart}; disponíveis agora=${available}.`,
  );

  const round = nextRound(deps.dataDir);
  if (available <= 0) {
    log("Sem saldo diário para o benchmark. Tente novamente amanhã (UTC).");
    return { round, executed: 0, stoppedBy: "sem-saldo" };
  }

  const catalog = await fetchCatalogPricing(baseFetch);
  const providers = new Map<string, string>();
  for (const model of options.models) {
    const vetting = await vetModel(model, catalog, baseFetch);
    if (vetting.ok) {
      providers.set(model, vetting.provider);
      log(`Modelo aceito: ${model} (provedor: ${vetting.provider}).`);
    } else {
      log(`Modelo recusado: ${model} — ${vetting.reason}.`);
    }
  }
  const models = options.models.filter((model) => providers.has(model));
  if (models.length === 0) {
    log("Nenhum modelo gratuito válido para rodar.");
    return { round, executed: 0, stoppedBy: "sem-modelos" };
  }

  const cap =
    options.maxCalls === null ? available : Math.min(options.maxCalls, available);
  const schedule = buildSchedule({ models, cases, round, maxCalls: cap });
  const services = new Map(models.map((model) => [model, deps.createService()] as const));

  const guard = createFetchGuard({
    baseFetch: deps.baseFetch,
    ledger: deps.ledger,
    allowedTotal: (day) => allowedTotalForDay({ day, startDay, quota, usedAtStart }),
    today: () => utcDay(new Date(deps.now())),
    now: deps.now,
    sleep: deps.sleep,
    minIntervalMs: deps.minIntervalMs ?? MIN_INTERVAL_MS,
  });

  const restoreConsole = redactConsole(secrets);
  guard.install();
  let executed = 0;
  let stoppedBy: RunSummary["stoppedBy"] = "concluido";
  log(`Rodada ${round}: ${schedule.length} chamada(s) planejada(s).`);

  try {
    for (const call of schedule) {
      const service = services.get(call.model);
      const provider = providers.get(call.model);
      if (service === undefined || provider === undefined) continue;

      const capture: Capture = { parseCalled: false, raw: undefined, parsed: undefined };
      await guard.waitTurn();
      guard.beginCase(call.model);
      const restoreEnv = applyModelEnv(deps.env, call.model);
      const startedAt = deps.now();
      let runFailed = false;
      try {
        await runAgent(service, call.benchCase, capture);
      } catch {
        runFailed = true;
      } finally {
        restoreEnv();
      }
      const durationMs = deps.now() - startedAt;
      const outcome = guard.endCase();

      if (outcome.modelMismatch) {
        log(
          "Execução interrompida: a requisição saiu com um modelo diferente do esperado.",
        );
        stoppedBy = "modelo";
        break;
      }
      if (outcome.ceilingBlocked) {
        log("Teto diário de requisições atingido: a rodada foi encerrada.");
        stoppedBy = "teto";
        break;
      }

      const observation: Observation = {
        runFailed,
        durationMs,
        timeoutMs: TIMEOUT_MS[call.benchCase.agent],
        http: outcome.http,
        parseCalled: capture.parseCalled,
        validItems: capture.parseCalled ? countValidItems(capture.parsed) : null,
        finishReason: outcome.completion?.finishReason ?? null,
      };
      const evaluation = evaluate(observation);
      const row: ResultRow = {
        rodada: round,
        hora: new Date(deps.now()).toISOString(),
        modelo: call.model,
        provedor: provider,
        agente: call.benchCase.agent,
        cenario: call.benchCase.scenario,
        duracaoMs: durationMs,
        sucesso: evaluation.sucesso,
        tipoFalha: evaluation.tipoFalha,
        statusHttp: evaluation.statusHttp,
        itensBrutos: capture.parseCalled
          ? countRawItems(call.benchCase.agent, capture.raw)
          : null,
        itensValidos: observation.validItems,
        fimResposta: outcome.completion?.finishReason ?? null,
        tokensSaida: outcome.completion?.completionTokens ?? null,
        tokensRaciocinio: outcome.completion?.reasoningTokens ?? null,
        saida: capture.parseCalled ? sanitizeOutput(capture.parsed, secrets()) : null,
      };
      appendRow(deps.dataDir, row);
      executed += 1;
      log(
        `${call.model} · ${call.benchCase.id}: ${evaluation.sucesso ? "ok" : `falha (${evaluation.tipoFalha})`} em ${durationMs} ms.`,
      );

      if (outcome.stop) {
        log(`Execução interrompida: ${outcome.stop.message}`);
        stoppedBy = "conta";
        break;
      }
    }
  } finally {
    guard.uninstall();
    restoreConsole();
  }

  return { round, executed, stoppedBy };
}
