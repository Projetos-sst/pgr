import {
  buildAnalysisQueue,
  estimateAiQuotaUse,
  riskAnalysisStep,
  type AiQuotaKindStatus,
  type RiskAnalysisQueueItem,
} from "@/shared/domains/pgr/risk-analysis-queue";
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
): AiQuotaKindStatus[] {
  return [
    { kind: FILL, used: fillUsed, limit: fillLimit },
    { kind: MEASURES, used: measuresUsed, limit: measuresLimit },
  ];
}

describe("riskAnalysisStep", () => {
  it("não avaliado → analysis; sem medida → measures; demais → null", () => {
    expect(riskAnalysisStep("not_assessed")).toBe("analysis");
    expect(riskAnalysisStep("no_measure")).toBe("measures");
    expect(riskAnalysisStep("incomplete")).toBeNull();
    expect(riskAnalysisStep("covered")).toBeNull();
  });
});

describe("buildAnalysisQueue", () => {
  it("exclui riscos cobertos ou incompletos e inverte a ordem recebida", () => {
    const received = [
      risk("newest", "not_assessed"),
      risk("covered", "covered"),
      risk("middle", "no_measure"),
      risk("incomplete", "incomplete"),
      risk("oldest", "not_assessed"),
    ];
    const queue = buildAnalysisQueue(received);
    expect(queue.map((i) => i.id)).toEqual(["oldest", "middle", "newest"]);
    expect(queue.map((i) => i.step)).toEqual(["analysis", "measures", "analysis"]);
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

  it("fila vazia não precisa de cota", () => {
    const [fill, measures] = estimateAiQuotaUse([], statuses(0, 0));
    expect(fill).toEqual({ kind: FILL, needed: 0, remaining: 0, enough: true });
    expect(measures).toEqual({ kind: MEASURES, needed: 0, remaining: 0, enough: true });
  });
});
