/**
 * @jest-environment node
 */
import {
  buildBlindSet,
  renderBlindSamples,
} from "../../../../../scripts/ai-model-benchmark/blind";
import { BENCH_CASES } from "../../../../../scripts/ai-model-benchmark/cases";
import { parseCli } from "../../../../../scripts/ai-model-benchmark/cli";
import {
  countRawItems,
  countValidItems,
  evaluate,
} from "../../../../../scripts/ai-model-benchmark/evaluate";
import {
  availableCalls,
  classifyHttp,
  dailyCeiling,
  endpointProviders,
  isZeroPricing,
  parseKeyQuota,
  waitBeforeNext,
  allowedTotalForDay,
} from "../../../../../scripts/ai-model-benchmark/quota";
import {
  redactSecrets,
  redactValue,
} from "../../../../../scripts/ai-model-benchmark/redact";
import {
  computeStats,
  median,
  renderReport,
} from "../../../../../scripts/ai-model-benchmark/report";
import {
  buildSchedule,
  filterCases,
} from "../../../../../scripts/ai-model-benchmark/schedule";
import {
  AGENT_KEYS,
  SCENARIO_KEYS,
  type Observation,
  type ResultRow,
} from "../../../../../scripts/ai-model-benchmark/types";

function row(overrides: Partial<ResultRow>): ResultRow {
  return {
    rodada: 1,
    hora: "2026-01-01T00:00:00.000Z",
    modelo: "a/one:free",
    provedor: "ProvA",
    agente: "risk-suggestion",
    cenario: "ruido",
    duracaoMs: 1000,
    sucesso: true,
    tipoFalha: null,
    statusHttp: 200,
    itensBrutos: 2,
    itensValidos: 2,
    fimResposta: "stop",
    tokensSaida: 100,
    tokensRaciocinio: null,
    saida: [{ x: 1 }],
    ...overrides,
  };
}

function observation(overrides: Partial<Observation>): Observation {
  return {
    runFailed: false,
    durationMs: 1000,
    timeoutMs: 60_000,
    http: [{ status: 200, errorInBody: false, aborted: false }],
    parseCalled: true,
    validItems: 1,
    ...overrides,
  };
}

describe("casos sintéticos", () => {
  it("são 12, com ids únicos e cobrindo todos os cenários e agentes", () => {
    expect(BENCH_CASES).toHaveLength(12);
    expect(new Set(BENCH_CASES.map((c) => c.id)).size).toBe(12);
    for (const scenario of SCENARIO_KEYS) {
      for (const agent of AGENT_KEYS) {
        expect(
          BENCH_CASES.some((c) => c.scenario === scenario && c.agent === agent),
        ).toBe(true);
      }
    }
  });
});

describe("quota", () => {
  it("teto = 30% do limite arredondado para baixo; sem limite, 15 (30% do menor plano)", () => {
    expect(dailyCeiling(50)).toBe(15);
    expect(dailyCeiling(1000)).toBe(300);
    expect(dailyCeiling(9)).toBe(2);
    expect(dailyCeiling(undefined)).toBe(15);
  });

  it("desconta o já usado hoje e nunca passa de remaining", () => {
    expect(availableCalls({ limit: 100 }, 10)).toBe(20);
    expect(availableCalls({ limit: 100, remaining: 5 }, 10)).toBe(5);
    expect(availableCalls({}, 45)).toBe(0);
    expect(availableCalls({ limit: 100 }, 99)).toBe(0);
  });

  it("lê used/limit/remaining mesmo quando faltam campos", () => {
    expect(
      parseKeyQuota({
        data: { free_model_daily_requests: { used: 3, limit: 50, remaining: 47 } },
      }),
    ).toEqual({ used: 3, limit: 50, remaining: 47 });
    expect(parseKeyQuota({ data: { free_model_daily_requests: { limit: 50 } } })).toEqual(
      {
        limit: 50,
      },
    );
    expect(parseKeyQuota({ data: {} })).toEqual({});
    expect(parseKeyQuota(null)).toEqual({});
  });

  it("total permitido: dia inicial respeita o saldo; novo dia usa o teto cheio", () => {
    const quota = { limit: 100, remaining: 8 };
    expect(
      allowedTotalForDay({ day: "d1", startDay: "d1", quota, usedAtStart: 10 }),
    ).toBe(18);
    expect(
      allowedTotalForDay({ day: "d2", startDay: "d1", quota, usedAtStart: 10 }),
    ).toBe(30);
  });

  it("classifica respostas HTTP", () => {
    expect(classifyHttp(200, "").kind).toBe("ok");
    expect(classifyHttp(401, "").kind).toBe("stop");
    expect(classifyHttp(402, "").kind).toBe("stop");
    expect(classifyHttp(403, "").kind).toBe("stop");
    expect(classifyHttp(429, '{"error":"free-models-per-day"}').kind).toBe("stop");
    expect(classifyHttp(429, "free-models-per-min exceeded").kind).toBe("stop");
    expect(classifyHttp(429, "provider rate limited").kind).toBe("provider-failure");
    expect(classifyHttp(500, "").kind).toBe("provider-failure");
  });

  it("preço zero exige todos os campos numéricos iguais a zero", () => {
    expect(isZeroPricing({ prompt: "0", completion: "0", request: 0 })).toBe(true);
    expect(isZeroPricing({ prompt: "0", completion: "0.000001" })).toBe(false);
    expect(isZeroPricing({ prompt: "abc" })).toBe(false);
    expect(isZeroPricing({})).toBe(false);
    expect(isZeroPricing(undefined)).toBe(false);
  });

  it("extrai os provedores dos endpoints", () => {
    expect(
      endpointProviders({ data: { endpoints: [{ provider_name: "ProvA" }] } }),
    ).toEqual(["ProvA"]);
    expect(endpointProviders({ data: { endpoints: [] } })).toEqual([]);
  });

  it("espera o que falta para 4 s desde a última requisição", () => {
    expect(waitBeforeNext(null, 10_000)).toBe(0);
    expect(waitBeforeNext(10_000, 11_000)).toBe(3000);
    expect(waitBeforeNext(10_000, 20_000)).toBe(0);
  });
});

describe("agenda", () => {
  const cases = BENCH_CASES;

  it("intercala os modelos caso a caso", () => {
    const schedule = buildSchedule({ models: ["a", "b"], cases, round: 1, maxCalls: 4 });
    expect(schedule.map((s) => s.model)).toEqual(["a", "b", "a", "b"]);
    expect(schedule[0].benchCase.id).toBe(schedule[1].benchCase.id);
    expect(schedule[2].benchCase.id).not.toBe(schedule[0].benchCase.id);
  });

  it("cada rodada começa em um caso diferente", () => {
    const first = (round: number) =>
      buildSchedule({ models: ["a"], cases, round, maxCalls: 1 })[0].benchCase.id;
    expect(new Set([1, 2, 3, 4].map(first)).size).toBe(4);
    expect(first(1 + cases.length)).toBe(first(1));
  });

  it("aplica filtros e limite de chamadas", () => {
    const filtered = filterCases(cases, ["ruido"], ["risk-assessment"]);
    expect(filtered).toHaveLength(1);
    expect(
      buildSchedule({ models: ["a", "b"], cases: filtered, round: 1, maxCalls: 1 }),
    ).toHaveLength(1);
    expect(buildSchedule({ models: [], cases, round: 1, maxCalls: null })).toEqual([]);
    expect(
      buildSchedule({ models: ["a"], cases, round: 1, maxCalls: null }),
    ).toHaveLength(12);
  });
});

describe("avaliação", () => {
  it("conta itens brutos por agente e válidos pelo retorno", () => {
    expect(countRawItems("risk-suggestion", { risks: [1, 2, 3] })).toBe(3);
    expect(countRawItems("control-measure", { measures: [1] })).toBe(1);
    expect(countRawItems("control-measure", { risks: [1] })).toBe(0);
    expect(countRawItems("risk-assessment", { probability: 2 })).toBe(1);
    expect(countRawItems("risk-assessment", null)).toBeNull();
    expect(countValidItems([1, 2])).toBe(2);
    expect(countValidItems([])).toBe(0);
    expect(countValidItems(null)).toBe(0);
    expect(countValidItems({ criterion: "qualitative" })).toBe(1);
  });

  it("sucesso quando há itens válidos", () => {
    expect(evaluate(observation({}))).toEqual({
      sucesso: true,
      tipoFalha: null,
      statusHttp: 200,
    });
  });

  it("lista vazia ou nulo é falha vazio", () => {
    expect(evaluate(observation({ validItems: 0 })).tipoFalha).toBe("vazio");
  });

  it("429 é limite; outro não-2xx, erro de rede e erro no corpo 200 são provedor", () => {
    const failed = { runFailed: true, validItems: null, parseCalled: false };
    const http = (status: number | null, errorInBody = false) => [
      { status, errorInBody, aborted: false },
    ];
    expect(evaluate(observation({ ...failed, http: http(429) })).tipoFalha).toBe(
      "limite",
    );
    expect(evaluate(observation({ ...failed, http: http(503) })).tipoFalha).toBe(
      "provedor",
    );
    expect(evaluate(observation({ ...failed, http: http(null) })).tipoFalha).toBe(
      "provedor",
    );
    expect(evaluate(observation({ ...failed, http: http(200, true) })).tipoFalha).toBe(
      "provedor",
    );
  });

  it("aborto ou duração acima do timeout é timeout", () => {
    const failed = { runFailed: true, validItems: null, parseCalled: false };
    expect(
      evaluate(
        observation({
          ...failed,
          http: [{ status: null, errorInBody: false, aborted: true }],
        }),
      ).tipoFalha,
    ).toBe("timeout");
    expect(evaluate(observation({ ...failed, durationMs: 60_000 })).tipoFalha).toBe(
      "timeout",
    );
  });

  it("HTTP 2xx sem parseOutput é formato", () => {
    expect(
      evaluate(observation({ runFailed: true, parseCalled: false, validItems: null }))
        .tipoFalha,
    ).toBe("formato");
  });
  it("resposta cortada pelo limite de saída é tokens", () => {
    expect(
      evaluate(
        observation({
          runFailed: true,
          parseCalled: false,
          validItems: null,
          finishReason: "length",
        }),
      ).tipoFalha,
    ).toBe("tokens");
  });
});

describe("relatório", () => {
  it("calcula mediana", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  it("agrega por modelo e aplica o corte", () => {
    const rows = [
      row({ rodada: 1 }),
      row({ rodada: 2, duracaoMs: 3000 }),
      row({
        modelo: "b/two:free",
        sucesso: false,
        tipoFalha: "formato",
        duracaoMs: 25_000,
      }),
      row({ modelo: "b/two:free", duracaoMs: 26_000 }),
    ];
    const [a, b] = computeStats(rows);
    expect(a.modelo).toBe("a/one:free");
    expect(a.chamadas).toBe(2);
    expect(a.taxaSucesso).toBe(1);
    expect(a.rodadas).toBe(2);
    expect(a.itensValidos).toBe(4);
    expect(a.aprovado).toBe(true);
    expect(b.falhas.formato).toBe(1);
    expect(b.piorMs).toBe(26_000);
    expect(b.aprovado).toBe(false);
  });

  it("falha acima de 10% reprova mesmo com mediana baixa", () => {
    const rows = [
      ...Array.from({ length: 8 }, () => row({})),
      row({ sucesso: false, tipoFalha: "provedor" }),
      row({ sucesso: false, tipoFalha: "provedor" }),
    ];
    expect(computeStats(rows)[0].aprovado).toBe(false);
  });

  it("renderiza a tabela Markdown e a mensagem vazia", () => {
    expect(renderReport([row({})])).toContain("| a/one:free | ProvA | 1 | 100.0% |");
    expect(renderReport([])).toContain("Nenhuma rodada");
  });
});

describe("avaliação cega", () => {
  const rows = [
    row({ modelo: "a/one:free" }),
    row({ modelo: "b/two:free" }),
    row({ modelo: "c/three:free", sucesso: false, tipoFalha: "vazio", saida: [] }),
    row({ modelo: "d/four:free", provedor: "ProvD" }),
  ];

  it("embaralha com código neutro e separa o gabarito", () => {
    const blind = buildBlindSet(rows, 7);
    expect(blind.amostras).toHaveLength(3);
    const samples = JSON.stringify(blind.amostras) + renderBlindSamples(blind.amostras);
    expect(samples).not.toMatch(/one|two|four|ProvA|ProvD|modelo|provedor/);
    expect(blind.gabarito.map((g) => g.codigo)).toEqual(
      blind.amostras.map((a) => a.codigo),
    );
    expect(blind.gabarito.every((g) => g.modelo.includes("/"))).toBe(true);
  });

  it("a mesma semente dá a mesma ordem", () => {
    expect(buildBlindSet(rows, 7).gabarito).toEqual(buildBlindSet(rows, 7).gabarito);
  });
});

describe("redação", () => {
  it("remove a chave e cabeçalhos Authorization", () => {
    const key = "sk-or-v1-segredo123";
    const error = new Error(`falhou com ${key}`);
    Object.assign(error, { headers: { Authorization: `Bearer ${key}` } });
    const text = redactValue(error, [key]);
    expect(text).not.toContain("segredo123");
    expect(redactSecrets('{"authorization":"Bearer abc.def"}', [])).not.toContain(
      "abc.def",
    );
  });
});

describe("cli", () => {
  it("interpreta run com filtros", () => {
    const parsed = parseCli([
      "run",
      "--models",
      "a/x:free,b/y:free",
      "--scenarios",
      "ruido",
      "--agents",
      "risk-assessment",
      "--max-calls",
      "5",
    ]);
    expect(parsed).toEqual({
      ok: true,
      command: {
        name: "run",
        models: ["a/x:free", "b/y:free"],
        scenarios: ["ruido"],
        agents: ["risk-assessment"],
        maxCalls: 5,
      },
    });
  });

  it("rejeita entradas inválidas", () => {
    expect(parseCli(["run"]).ok).toBe(false);
    expect(parseCli(["run", "--models", "a/x:free", "--scenarios", "x"]).ok).toBe(false);
    expect(parseCli(["run", "--models", "a/x:free", "--max-calls", "-1"]).ok).toBe(false);
    expect(parseCli(["nada"]).ok).toBe(false);
    expect(parseCli(["run", "--models", "a/x:free,b/y"])).toEqual({
      ok: false,
      error: "Só modelo gratuito, com id terminado em :free. Recusado: b/y.",
    });
    expect(parseCli(["report"]).ok).toBe(true);
    expect(parseCli(["blind", "--seed", "3"])).toEqual({
      ok: true,
      command: { name: "blind", seed: 3 },
    });
  });
});
