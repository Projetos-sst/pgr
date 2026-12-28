/**
 * @jest-environment node
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MastraAiService } from "@/shared/integrations/agents/core/mastra-ai-service";

import { createLedger } from "../../../../../scripts/ai-model-benchmark/ledger";
import {
  runBenchmark,
  redactConsole,
} from "../../../../../scripts/ai-model-benchmark/runner";
import { readRows, roundFileName } from "../../../../../scripts/ai-model-benchmark/store";

jest.mock("@mastra/core/agent", () => {
  type Candidate = { model: string; maxRetries: number };

  class Agent {
    private readonly chain: Candidate[];

    constructor(config: { model: Candidate[] }) {
      this.chain = config.model;
    }

    async generate(_prompt: string, options: { abortSignal?: AbortSignal }) {
      const first = this.chain[0].model.replace(/^openrouter\//, "");
      const key = process.env.OPENROUTER_API_KEY;
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ model: first, chain: this.chain, messages: [] }),
        signal: options.abortSignal,
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(
          `Provider returned ${response.status}: ${text} (Authorization: Bearer ${key})`,
        );
      }
      const payload: { choices: { message: { content: string } }[] } = JSON.parse(text);
      return { object: JSON.parse(payload.choices[0].message.content) };
    }
  }

  return { Agent };
});

const API_KEY = "sk-or-v1-chave-falsa-para-teste";
const ENV_KEYS = [
  "OPENROUTER_API_KEY",
  "AI_SUGGESTION_MODEL",
  "AI_FALLBACK_MODELS",
  "AI_FALLBACK_MODEL",
  "AI_MAX_RETRIES_PER_MODEL",
] as const;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function completion(model: string, content: unknown): Response {
  return json({
    id: "gen-1",
    object: "chat.completion",
    created: 1,
    model,
    provider: "ProvA",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: { role: "assistant", content: JSON.stringify(content) },
      },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  });
}

const SUGGESTION = {
  risks: [
    {
      agentType: "physical",
      hazard: "Ruído",
      description: "Exposição a ruído contínuo.",
      sources: "Prensas",
      propagation: "Aérea",
      possibleInjuries: "Perda auditiva",
      exposureTime: "habitual",
    },
  ],
};

const ASSESSMENT = {
  criterion: "qualitative",
  probability: 3,
  severity: 3,
  evaluationMethod: null,
  justification: "Exposição frequente.",
};

describe("runBenchmark", () => {
  const saved: Record<string, string | undefined> = {};
  const originalFetch = globalThis.fetch;
  let dir = "";
  let chains: string[] = [];

  beforeEach(() => {
    chains = [];
    dir = mkdtempSync(join(tmpdir(), "ai-bench-run-"));
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    process.env.OPENROUTER_API_KEY = API_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const key of ENV_KEYS) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function deps(baseFetch: typeof fetch, logs: string[]) {
    return {
      apiKey: API_KEY,
      env: process.env,
      baseFetch,
      createService: () => new MastraAiService(),
      dataDir: dir,
      ledger: createLedger(dir),
      now: () => Date.now(),
      sleep: async () => undefined,
      log: (line: string) => logs.push(line),
    };
  }

  function fakeFetch(
    chat: (model: string, index: number) => Response,
    chatModels: string[],
    envSeen: Array<string | undefined>,
  ): typeof fetch {
    return async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = new URL(url).pathname;
      if (path.endsWith("/key")) {
        return json({
          data: { free_model_daily_requests: { used: 0, limit: 100, remaining: 100 } },
        });
      }
      if (path.endsWith("/api/v1/models")) {
        return json({
          data: ["a/one:free", "b/two:free"].map((id) => ({
            id,
            pricing: { prompt: "0", completion: "0" },
          })),
        });
      }
      if (path.endsWith("/endpoints")) {
        return json({
          data: { endpoints: [{ provider_name: "ProvA", pricing: { prompt: "0" } }] },
        });
      }
      if (path.endsWith("/chat/completions")) {
        const body: unknown = JSON.parse(String(init?.body));
        const model =
          typeof body === "object" && body !== null && "model" in body
            ? String(body.model)
            : "";
        chatModels.push(model);
        if (typeof body === "object" && body !== null && "chain" in body) {
          chains.push(JSON.stringify(body.chain));
        }
        envSeen.push(process.env.AI_SUGGESTION_MODEL);
        return chat(model, chatModels.length);
      }
      return json({}, 404);
    };
  }

  it("roda 2 modelos x 2 agentes intercalados até o JSONL, sem reserva nem retry", async () => {
    const chatModels: string[] = [];
    const envSeen: Array<string | undefined> = [];
    const logs: string[] = [];
    const baseFetch = fakeFetch(
      (model, index) => {
        if (model === "b/two:free" && index > 2) {
          return json({ error: { message: "provider busy" } }, 429);
        }
        return completion(model, index <= 2 ? SUGGESTION : ASSESSMENT);
      },
      chatModels,
      envSeen,
    );

    const logged: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    let summary;
    try {
      summary = await runBenchmark(
        {
          models: ["a/one:free", "b/two:free"],
          scenarios: ["ruido"],
          agents: ["risk-suggestion", "risk-assessment"],
          maxCalls: null,
        },
        deps(baseFetch, logs),
      );
    } finally {
      console.error = originalError;
    }

    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(API_KEY);
    expect(chains).toEqual(
      chatModels.map((model) =>
        JSON.stringify([{ model: `openrouter/${model}`, maxRetries: 0 }]),
      ),
    );
    expect(summary).toEqual({ round: 1, executed: 4, stoppedBy: "concluido" });
    expect(chatModels).toEqual(["a/one:free", "b/two:free", "a/one:free", "b/two:free"]);
    expect(envSeen).toEqual(["a/one:free", "b/two:free", "a/one:free", "b/two:free"]);
    expect(process.env.AI_SUGGESTION_MODEL).toBeUndefined();
    expect(globalThis.fetch).toBe(originalFetch);

    const rows = readRows(dir);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.modelo)).toEqual([
      "a/one:free",
      "b/two:free",
      "a/one:free",
      "b/two:free",
    ]);
    expect(rows[0]).toMatchObject({
      rodada: 1,
      provedor: "ProvA",
      agente: "risk-suggestion",
      sucesso: true,
      itensBrutos: 1,
      itensValidos: 1,
    });
    expect(rows[2]).toMatchObject({
      agente: "risk-assessment",
      sucesso: true,
      itensValidos: 1,
    });
    expect(rows[3]).toMatchObject({
      sucesso: false,
      tipoFalha: "limite",
      statusHttp: 429,
    });
    expect(createLedger(dir).count(new Date().toISOString().slice(0, 10))).toBe(4);
    expect(readFileSync(join(dir, roundFileName(1)), "utf8")).not.toContain(API_KEY);
  });

  it("para a rodada ao receber 429 de limite da conta", async () => {
    const chatModels: string[] = [];
    const logs: string[] = [];
    const baseFetch = fakeFetch(
      () => json({ error: { message: "Rate limit exceeded: free-models-per-day" } }, 429),
      chatModels,
      [],
    );
    const summary = await runBenchmark(
      {
        models: ["a/one:free", "b/two:free"],
        scenarios: ["ruido"],
        agents: ["risk-suggestion"],
        maxCalls: null,
      },
      deps(baseFetch, logs),
    );
    expect(summary.stoppedBy).toBe("conta");
    expect(chatModels).toHaveLength(1);
    expect(readRows(dir)).toHaveLength(1);
  });

  it("deixa a espera entre requisições fora do tempo medido", async () => {
    let clock = Date.now();
    const base = deps(
      fakeFetch(
        (model) => {
          clock += 1000;
          return completion(model, SUGGESTION);
        },
        [],
        [],
      ),
      [],
    );
    await runBenchmark(
      {
        models: ["a/one:free", "b/two:free"],
        scenarios: ["ruido"],
        agents: ["risk-suggestion"],
        maxCalls: null,
      },
      {
        ...base,
        now: () => clock,
        sleep: async (ms) => {
          clock += ms;
        },
      },
    );
    expect(readRows(dir).map((row) => row.duracaoMs)).toEqual([1000, 1000]);
  });

  it("recusa modelo fora do catálogo gratuito e não envia nada", async () => {
    const chatModels: string[] = [];
    const logs: string[] = [];
    const baseFetch = fakeFetch(() => completion("x", SUGGESTION), chatModels, []);
    const summary = await runBenchmark(
      { models: ["nao/existe"], scenarios: null, agents: null, maxCalls: null },
      deps(baseFetch, logs),
    );
    expect(summary.stoppedBy).toBe("sem-modelos");
    expect(chatModels).toHaveLength(0);
    expect(logs.join("\n")).toContain("Modelo recusado");
  });

  it("encerra a rodada no teto diário sem gravar a chamada bloqueada", async () => {
    const chatModels: string[] = [];
    const logs: string[] = [];
    const day = new Date().toISOString().slice(0, 10);
    const inner = fakeFetch(
      () => {
        createLedger(dir).increment(day);
        return completion("a/one:free", SUGGESTION);
      },
      chatModels,
      [],
    );
    const baseFetch: typeof fetch = async (input, init) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).pathname.endsWith("/key")) {
        return json({
          data: { free_model_daily_requests: { used: 0, limit: 10, remaining: 10 } },
        });
      }
      return inner(input, init);
    };
    const summary = await runBenchmark(
      {
        models: ["a/one:free"],
        scenarios: null,
        agents: ["risk-suggestion"],
        maxCalls: null,
      },
      deps(baseFetch, logs),
    );
    expect(summary).toMatchObject({ executed: 2, stoppedBy: "teto" });
    expect(chatModels).toHaveLength(2);
    expect(readRows(dir)).toHaveLength(2);
    expect(logs.join("\n")).toContain("Teto diário");
  });

  it("redige a chave nos erros enviados ao console durante a execução", () => {
    const received: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      received.push(args);
    };
    const restore = redactConsole(() => [API_KEY]);
    try {
      const error = new Error(`falha com ${API_KEY}`);
      Object.assign(error, { requestHeaders: { Authorization: `Bearer ${API_KEY}` } });
      console.error("[agents] falhou:", error);
    } finally {
      restore();
      console.error = originalError;
    }
    expect(JSON.stringify(received)).not.toContain(API_KEY);
    expect(JSON.stringify(received)).toContain("REDACTED");
  });
});
