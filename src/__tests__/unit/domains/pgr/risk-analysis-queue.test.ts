import {
  buildAnalysisQueue,
  estimateAiQuotaUse,
  riskAnalysisStep,
  type AiQuotaStatuses,
  type RiskAnalysisQueueItem,
} from "@/shared/domains/pgr/risk-analysis-queue";
import {
  currentQueueIndex,
  nextQueueId,
} from "@/app/(protected)/ges/[id]/analyze/_components/queue-navigation";
import type { GesRiskItem } from "@/shared/domains/pgr/ges-risks";
import type { RiskPlanCoverage } from "@/shared/domains/pgr/plan-coverage";

function risk(id: string, coverage: RiskPlanCoverage): GesRiskItem {
  return {
    id,
    agentType: "physical",
    hazard: null,
    description: `risco ${id}`,
    riskLevel: null,
    result: null,
    coverage,
  };
}

function queueItem(
  id: string,
  step: RiskAnalysisQueueItem["step"],
): RiskAnalysisQueueItem {
  return { ...risk(id, step === "analysis" ? "not_assessed" : "no_measure"), step };
}

const FILL = "risk_assessment_fill";
const MEASURES = "control_measure_suggestion";

function statuses(
  fillLimit: number | null,
  measuresLimit: number | null,
  fillUsed = 0,
  measuresUsed = 0,
): AiQuotaStatuses {
  return [
    { kind: FILL, used: fillUsed, limit: fillLimit },
    { kind: MEASURES, used: measuresUsed, limit: measuresLimit },
  ];
}

describe("riskAnalysisStep", () => {
  it("não avaliado → analysis; sem medida ou com medida incompleta → measures; coberto → null", () => {
    expect(riskAnalysisStep("not_assessed", null)).toBe("analysis");
    expect(riskAnalysisStep("no_measure", "moderate")).toBe("measures");
    expect(riskAnalysisStep("incomplete", "substantial")).toBe("measures");
    expect(riskAnalysisStep("covered", "moderate")).toBeNull();
  });

  it("tolerável ou trivial sem medida não entra na fila", () => {
    expect(riskAnalysisStep("no_measure", "tolerable")).toBeNull();
    expect(riskAnalysisStep("no_measure", "trivial")).toBeNull();
    expect(
      buildAnalysisQueue([
        { ...risk("a", "no_measure"), result: "tolerable" },
        { ...risk("b", "no_measure"), result: "moderate" },
      ]).map((i) => i.id),
    ).toEqual(["b"]);
  });
});

describe("buildAnalysisQueue", () => {
  it("exclui riscos cobertos, mantém o incompleto na etapa de medidas e inverte a ordem", () => {
    const received = [
      risk("newest", "not_assessed"),
      risk("covered", "covered"),
      risk("middle", "no_measure"),
      risk("incomplete", "incomplete"),
      risk("oldest", "not_assessed"),
    ];
    const queue = buildAnalysisQueue(received);
    expect(queue.map((i) => i.id)).toEqual(["oldest", "incomplete", "middle", "newest"]);
    expect(queue.map((i) => i.step)).toEqual([
      "analysis",
      "measures",
      "measures",
      "analysis",
    ]);
  });

  it("risco incompleto que fica coberto sai da fila e o próximo é outro risco", () => {
    const before = buildAnalysisQueue([risk("b", "no_measure"), risk("a", "incomplete")]);
    expect(before.map((i) => i.id)).toEqual(["a", "b"]);
    const after = buildAnalysisQueue([risk("b", "no_measure"), risk("a", "covered")]);
    expect(after.map((i) => i.id)).toEqual(["b"]);
    expect(after[currentQueueIndex(after, "a")].id).toBe("b");
    expect(nextQueueId(before, currentQueueIndex(before, "a"))).toBe("b");
  });

  it("não altera o array recebido", () => {
    const received = [risk("a", "not_assessed"), risk("b", "no_measure")];
    buildAnalysisQueue(received);
    expect(received.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("fila vazia quando nenhum risco tem etapa", () => {
    expect(buildAnalysisQueue([risk("a", "covered")])).toEqual([]);
  });
});

describe("estimateAiQuotaUse", () => {
  const queue = [queueItem("a", "analysis"), queueItem("b", "measures")];

  it("análise = 1 por item em analysis; medidas = 1 por item da fila", () => {
    const [fill, measures] = estimateAiQuotaUse(queue, statuses(20, 20, 5, 5));
    expect(fill).toEqual({ kind: FILL, needed: 1, remaining: 15, enough: true });
    expect(measures).toEqual({
      kind: MEASURES,
      needed: 2,
      remaining: 15,
      enough: true,
    });
  });

  it("limite null (plano pro) é ilimitado", () => {
    const [fill, measures] = estimateAiQuotaUse(queue, statuses(null, null, 999, 999));
    expect(fill).toEqual({ kind: FILL, needed: 1, remaining: null, enough: true });
    expect(measures).toEqual({
      kind: MEASURES,
      needed: 2,
      remaining: null,
      enough: true,
    });
  });

  it("cota insuficiente marca enough false", () => {
    const [fill, measures] = estimateAiQuotaUse(queue, statuses(3, 20, 2, 19));
    expect(fill).toEqual({ kind: FILL, needed: 1, remaining: 1, enough: true });
    expect(measures).toEqual({
      kind: MEASURES,
      needed: 2,
      remaining: 1,
      enough: false,
    });
  });

  it("cota esgotada gera remaining 0 e enough false", () => {
    const [fill] = estimateAiQuotaUse(queue, statuses(1, 1, 1, 1));
    expect(fill).toEqual({ kind: FILL, needed: 1, remaining: 0, enough: false });
  });

  it("risco incompleto conta na cota de medidas, porque a IA continua disponível para ele", () => {
    const incomplete = buildAnalysisQueue([
      risk("a", "incomplete"),
      risk("b", "no_measure"),
    ]);
    const [fill, measures] = estimateAiQuotaUse(incomplete, statuses(20, 20));
    expect(fill.needed).toBe(0);
    expect(measures).toEqual({ kind: MEASURES, needed: 2, remaining: 20, enough: true });
  });

  it("fila vazia não precisa de cota", () => {
    const [fill, measures] = estimateAiQuotaUse([], statuses(0, 0));
    expect(fill).toEqual({ kind: FILL, needed: 0, remaining: 0, enough: true });
    expect(measures).toEqual({ kind: MEASURES, needed: 0, remaining: 0, enough: true });
  });
});
