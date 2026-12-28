/**
 * @jest-environment node
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createFetchGuard,
  GuardBlockedError,
  isChatRequest,
} from "../../../../../scripts/ai-model-benchmark/fetch-guard";
import { createLedger } from "../../../../../scripts/ai-model-benchmark/ledger";
import {
  fetchCatalogPricing,
  fetchKeyQuota,
  OpenRouterAuthError,
  vetModel,
  type FetchFn,
} from "../../../../../scripts/ai-model-benchmark/openrouter";
import {
  appendRow,
  nextRound,
  readRows,
  writeBlindFiles,
} from "../../../../../scripts/ai-model-benchmark/store";
import type { ResultRow } from "../../../../../scripts/ai-model-benchmark/types";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ai-bench-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("ledger", () => {
  it("conta por dia e persiste entre instâncias", () => {
    const ledger = createLedger(dir);
    expect(ledger.count("2026-01-01")).toBe(0);
    ledger.increment("2026-01-01");
    ledger.increment("2026-01-01");
    ledger.increment("2026-01-02");
    const again = createLedger(dir);
    expect(again.count("2026-01-01")).toBe(2);
    expect(again.count("2026-01-02")).toBe(1);
  });
});

describe("store", () => {
  const row: ResultRow = {
    rodada: 1,
    hora: "2026-01-01T00:00:00.000Z",
    modelo: "a/one:free",
    provedor: "ProvA",
    agente: "risk-suggestion",
    cenario: "ruido",
    duracaoMs: 10,
    sucesso: true,
    tipoFalha: null,
    statusHttp: 200,
    itensBrutos: 1,
    itensValidos: 1,
    fimResposta: "stop",
    tokensSaida: 10,
    tokensRaciocinio: null,
    saida: [1],
  };

  it("grava um JSONL por rodada e lê de volta", () => {
    expect(nextRound(dir)).toBe(1);
    appendRow(dir, row);
    appendRow(dir, { ...row, rodada: 2 });
    expect(nextRound(dir)).toBe(3);
    expect(readRows(dir).map((r) => r.rodada)).toEqual([1, 2]);
  });

  it("grava amostras e gabarito em arquivos separados", () => {
    const files = writeBlindFiles(dir, {
      amostras: [
        { codigo: "A001", agente: "risk-suggestion", cenario: "ruido", saida: [1] },
      ],
      gabarito: [{ codigo: "A001", modelo: "a/one:free", provedor: "ProvA", rodada: 1 }],
    });
    expect(files.samplesPath).not.toBe(files.keyPath);
    expect(readFileSync(files.samplesPath, "utf8")).not.toContain("a/one");
    expect(readFileSync(files.keyPath, "utf8")).toContain("a/one:free");
  });
});

describe("openrouter", () => {
  it("401 em /key encerra com mensagem clara e sem a chave", async () => {
    const fetchFn: FetchFn = async () => json({}, 401);
    const result = fetchKeyQuota("sk-or-secreta", fetchFn);
    await expect(result).rejects.toBeInstanceOf(OpenRouterAuthError);
    await expect(result).rejects.toThrow(/401/);
    await result.catch((error: unknown) => {
      expect(String(error)).not.toContain("sk-or-secreta");
    });
  });

  it("lê a cota e envia a chave só no cabeçalho", async () => {
    const seen: RequestInit[] = [];
    const fetchFn: FetchFn = async (_url, init) => {
      if (init) seen.push(init);
      return json({
        data: { free_model_daily_requests: { used: 1, limit: 50, remaining: 49 } },
      });
    };
    expect(await fetchKeyQuota("k", fetchFn)).toEqual({
      used: 1,
      limit: 50,
      remaining: 49,
    });
    expect(seen).toHaveLength(1);
  });

  it("aceita modelo de preço zero com provedor e recusa os demais", async () => {
    const fetchFn: FetchFn = async (url) => {
      if (url.endsWith("/models")) {
        return json({
          data: [
            { id: "free/m:free", pricing: { prompt: "0", completion: "0" } },
            { id: "paid/m", pricing: { prompt: "0.1", completion: "0" } },
            { id: "free/noprov:free", pricing: { prompt: "0", completion: "0" } },
          ],
        });
      }
      if (url.includes("/free/noprov:free/")) return json({ data: { endpoints: [] } });
      return json({
        data: { endpoints: [{ provider_name: "ProvA", pricing: { prompt: "0" } }] },
      });
    };
    const catalog = await fetchCatalogPricing(fetchFn);
    expect(await vetModel("free/m:free", catalog, fetchFn)).toEqual({
      ok: true,
      provider: "ProvA",
    });
    expect((await vetModel("paid/m", catalog, fetchFn)).ok).toBe(false);
    expect((await vetModel("free/noprov:free", catalog, fetchFn)).ok).toBe(false);
    expect((await vetModel("nao/existe", catalog, fetchFn)).ok).toBe(false);
  });

  it("recusa id sem :free mesmo com preço zero no catálogo, sem consultar provedores", async () => {
    const urls: string[] = [];
    const fetchFn: FetchFn = async (url) => {
      urls.push(url);
      return json({});
    };
    const catalog = new Map<string, unknown>([
      ["a/one", { prompt: "0", completion: "0" }],
    ]);
    expect(await vetModel("a/one", catalog, fetchFn)).toEqual({
      ok: false,
      reason: "o id não termina em :free",
    });
    expect(urls).toEqual([]);
  });
});

describe("fetch guard", () => {
  const CHAT = "https://openrouter.ai/api/v1/chat/completions";
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
  });

  function setup(allowed: number, responder: (url: string) => Response | Error) {
    const sent: string[] = [];
    const sleeps: number[] = [];
    let clock = 1_000_000;
    const baseFetch: typeof fetch = async (input) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      sent.push(url);
      const result = responder(url);
      if (result instanceof Error) throw result;
      return result;
    };
    const ledger = createLedger(dir);
    const guard = createFetchGuard({
      baseFetch,
      ledger,
      allowedTotal: () => allowed,
      today: () => "2026-01-01",
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    guard.install();
    return { guard, ledger, sent, sleeps };
  }

  const chatInit = (model: string): RequestInit => ({
    method: "POST",
    body: JSON.stringify({ model }),
  });

  it("identifica só o POST de chat/completions", () => {
    expect(isChatRequest(CHAT, "POST")).toBe(true);
    expect(isChatRequest(CHAT, "GET")).toBe(false);
    expect(isChatRequest("https://openrouter.ai/api/v1/models", "POST")).toBe(false);
  });

  it("conta toda requisição de chat, inclusive a que falha, e ignora as demais", async () => {
    const { guard, ledger, sent } = setup(10, (url) =>
      url.includes("chat") ? json({ error: "x" }, 500) : json({}),
    );
    guard.beginCase("a/one:free");
    await fetch("https://openrouter.ai/api/v1/models");
    await fetch(CHAT, chatInit("a/one:free"));
    expect(ledger.count("2026-01-01")).toBe(1);
    expect(sent).toHaveLength(2);
    const outcome = guard.endCase();
    expect(outcome.http).toEqual([{ status: 500, errorInBody: false, aborted: false }]);
    guard.uninstall();
  });

  it("grava no ledger antes do envio e conta erro de rede", async () => {
    const { guard, ledger } = setup(10, () => new Error("queda"));
    guard.beginCase("a/one:free");
    await expect(fetch(CHAT, chatInit("a/one:free"))).rejects.toThrow("queda");
    expect(ledger.count("2026-01-01")).toBe(1);
    expect(guard.endCase().http[0].status).toBeNull();
    guard.uninstall();
  });

  it("bloqueia a requisição que passaria do teto sem enviá-la", async () => {
    const { guard, ledger, sent } = setup(1, () => json({ ok: true }));
    guard.beginCase("a/one:free");
    await fetch(CHAT, chatInit("a/one:free"));
    await expect(fetch(CHAT, chatInit("a/one:free"))).rejects.toBeInstanceOf(
      GuardBlockedError,
    );
    expect(sent).toHaveLength(1);
    expect(ledger.count("2026-01-01")).toBe(1);
    expect(guard.endCase().ceilingBlocked).toBe(true);
    guard.uninstall();
  });

  it("espera 4 s entre requisições enviadas", async () => {
    const { guard, sleeps } = setup(10, () => json({ ok: true }));
    guard.beginCase("a/one:free");
    await fetch(CHAT, chatInit("a/one:free"));
    await fetch(CHAT, chatInit("a/one:free"));
    expect(sleeps).toEqual([0, 4000]);
    guard.uninstall();
  });

  it("para após 401/402/403 e 429 de limite da conta, bloqueando novas requisições", async () => {
    const { guard, sent } = setup(10, () =>
      json({ error: { message: "free-models-per-day" } }, 429),
    );
    guard.beginCase("a/one:free");
    await fetch(CHAT, chatInit("a/one:free"));
    await expect(fetch(CHAT, chatInit("a/one:free"))).rejects.toBeInstanceOf(
      GuardBlockedError,
    );
    expect(sent).toHaveLength(1);
    expect(guard.endCase().stop?.status).toBe(429);
    guard.uninstall();
  });

  it("429 do provedor não para a execução", async () => {
    const { guard } = setup(10, () => json({ error: { message: "provider busy" } }, 429));
    guard.beginCase("a/one:free");
    await fetch(CHAT, chatInit("a/one:free"));
    await fetch(CHAT, chatInit("a/one:free"));
    expect(guard.endCase().stop).toBeNull();
    guard.uninstall();
  });

  it("recusa requisição cujo modelo difere do esperado", async () => {
    const { guard, sent } = setup(10, () => json({ ok: true }));
    guard.beginCase("a/one:free");
    await expect(fetch(CHAT, chatInit("b/two:free"))).rejects.toBeInstanceOf(
      GuardBlockedError,
    );
    expect(sent).toHaveLength(0);
    expect(guard.endCase().modelMismatch).toBe(true);
    guard.uninstall();
  });

  it.each([
    ["modelo pago", JSON.stringify({ model: "a/one" })],
    ["corpo sem modelo", JSON.stringify({})],
    ["corpo ilegível", "{"],
    ["corpo que não é texto", new Blob([JSON.stringify({ model: "a/one:free" })])],
  ])("recusa %s antes do envio", async (_name, body) => {
    const { guard, ledger, sent } = setup(10, () => json({ ok: true }));
    guard.beginCase("a/one");
    await expect(fetch(CHAT, { method: "POST", body })).rejects.toBeInstanceOf(
      GuardBlockedError,
    );
    expect(sent).toHaveLength(0);
    expect(ledger.count("2026-01-01")).toBe(0);
    guard.uninstall();
  });

  it("recusa POST em outra rota da OpenRouter", async () => {
    const { guard, sent } = setup(10, () => json({ ok: true }));
    guard.beginCase("a/one:free");
    await expect(
      fetch("https://openrouter.ai/api/v1/responses", chatInit("a/one:free")),
    ).rejects.toBeInstanceOf(GuardBlockedError);
    expect(sent).toHaveLength(0);
    guard.uninstall();
  });

  it("guarda o motivo do fim e os tokens da resposta de chat", async () => {
    const { guard } = setup(10, () =>
      json({
        choices: [{ finish_reason: "length", message: { content: "" } }],
        usage: {
          completion_tokens: 2048,
          completion_tokens_details: { reasoning_tokens: 2000 },
        },
      }),
    );
    guard.beginCase("a/one:free");
    await fetch(CHAT, chatInit("a/one:free"));
    expect(guard.endCase().completion).toEqual({
      finishReason: "length",
      completionTokens: 2048,
      reasoningTokens: 2000,
    });
    guard.uninstall();
  });

  it("detecta corpo 200 com erro sem consumir a resposta do SDK", async () => {
    const { guard } = setup(10, () => json({ error: { message: "falhou" } }));
    guard.beginCase("a/one:free");
    const response = await fetch(CHAT, chatInit("a/one:free"));
    expect(await response.json()).toEqual({ error: { message: "falhou" } });
    expect(guard.endCase().http[0].errorInBody).toBe(true);
    guard.uninstall();
  });

  it("restaura o fetch global ao desinstalar", () => {
    const { guard } = setup(10, () => json({}));
    expect(globalThis.fetch).not.toBe(original);
    guard.uninstall();
    expect(globalThis.fetch).toBe(original);
  });
});
