/**
 * @jest-environment node
 */
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { QuotaExceededError } from "@/shared/errors/quota-exceeded-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import type {
  RiskControlContext,
  SuggestedControlMeasure,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";

jest.mock("server-only", () => ({}));

const fetchRiskControlContext = jest.fn();
const countAiUsageInCurrentMonth = jest.fn();
const recordAiUsage = jest.fn();
const requestControlMeasureFill = jest.fn();

jest.mock("@/shared/db/repositories/ai-control-measures", () => ({
  fetchRiskControlContext: (...a: unknown[]) => fetchRiskControlContext(...a),
}));
jest.mock("@/shared/db/repositories/control-measures", () => ({
  createControlMeasure: jest.fn(),
}));
jest.mock("@/shared/db/repositories/ai-risk-suggestion", () => ({
  countAiUsageInCurrentMonth: (...a: unknown[]) => countAiUsageInCurrentMonth(...a),
  recordAiUsage: (...a: unknown[]) => recordAiUsage(...a),
}));
jest.mock("@/shared/integrations/agents", () => ({
  requestControlMeasureFill: (...a: unknown[]) => requestControlMeasureFill(...a),
}));
jest.mock("@/shared/dates", () => ({
  todayInSaoPaulo: () => "2026-12-20",
}));

import { runControlMeasureFill } from "@/shared/server/pgr/ai-control-measure-fill-core";

const CTX: Pick<TenantContext, "tenantId" | "plan"> = { tenantId: "org_a", plan: "pro" };

const RISK: RiskControlContext = {
  agentType: "physical",
  hazard: "Ruído",
  description: "Ruído contínuo",
  sources: null,
  possibleInjuries: null,
  gesName: "Solda",
  processDescription: null,
  environment: null,
  roleTitles: [],
  classification: "substantial",
  riskLevel: 15,
  existingMeasures: [
    {
      controlLevel: "collective_protection",
      text: "Instalar enclausuramento",
      applicable: true,
    },
  ],
};

const MEASURE: SuggestedControlMeasure = {
  controlLevel: "collective_protection",
  actionWhat: "Instalar enclausuramento",
  actionWhy: undefined,
  actionHow: "Contratar projeto",
  actionTracking: undefined,
  actionMeasurement: undefined,
  monitoring: undefined,
  justification: undefined,
};

const INPUT = { controlLevel: "collective_protection", status: "introduced" };

beforeEach(() => {
  jest.clearAllMocks();
  fetchRiskControlContext.mockResolvedValue(RISK);
  countAiUsageInCurrentMonth.mockResolvedValue(0);
  requestControlMeasureFill.mockResolvedValue([MEASURE]);
});

describe("runControlMeasureFill", () => {
  it("foco inválido falha antes de qualquer consulta e da IA", async () => {
    await expect(
      runControlMeasureFill(CTX, "risk_1", { controlLevel: "x" }),
    ).rejects.toBeDefined();
    expect(fetchRiskControlContext).not.toHaveBeenCalled();
    expect(requestControlMeasureFill).not.toHaveBeenCalled();
  });

  it("risco de outro escritório não chama a IA", async () => {
    fetchRiskControlContext.mockResolvedValue(null);
    await expect(runControlMeasureFill(CTX, "risk_x", INPUT)).rejects.toBeInstanceOf(
      ReferenceNotFoundError,
    );
    expect(requestControlMeasureFill).not.toHaveBeenCalled();
  });

  it("cota estourada não chama a IA", async () => {
    countAiUsageInCurrentMonth.mockResolvedValue(999);
    await expect(
      runControlMeasureFill({ tenantId: "org_a", plan: "free" }, "risk_1", INPUT),
    ).rejects.toBeInstanceOf(QuotaExceededError);
    expect(requestControlMeasureFill).not.toHaveBeenCalled();
    expect(recordAiUsage).not.toHaveBeenCalled();
  });

  it("IA indisponível propaga o erro e não registra uso", async () => {
    requestControlMeasureFill.mockRejectedValue(new Error("fora do ar"));
    await expect(runControlMeasureFill(CTX, "risk_1", INPUT)).rejects.toThrow(
      "fora do ar",
    );
    expect(recordAiUsage).not.toHaveBeenCalled();
  });

  it("devolve a medida do nível com o prazo da classificação e registra uso", async () => {
    const result = await runControlMeasureFill(CTX, "risk_1", INPUT);
    expect(result.measure).toEqual(MEASURE);
    expect(result.suggestedDeadline).toBe("2027-01-19");
    expect(recordAiUsage).toHaveBeenCalledTimes(1);
    expect(requestControlMeasureFill).toHaveBeenCalledWith(
      RISK,
      expect.objectContaining({ controlLevel: "collective_protection" }),
    );
  });

  it("sem avaliação não sugere prazo", async () => {
    fetchRiskControlContext.mockResolvedValue({ ...RISK, classification: null });
    const result = await runControlMeasureFill(CTX, "risk_1", INPUT);
    expect(result.measure).toEqual(MEASURE);
    expect(result.suggestedDeadline).toBeNull();
  });

  it("sem medida do nível pedido não registra uso", async () => {
    const result = await runControlMeasureFill(CTX, "risk_1", {
      controlLevel: "ppe",
    });
    expect(result).toEqual({ measure: null, suggestedDeadline: null });
    expect(recordAiUsage).not.toHaveBeenCalled();
  });

  it("na edição, com o nível já cadastrado, a medida é devolvida", async () => {
    const result = await runControlMeasureFill(CTX, "risk_1", INPUT);
    expect(RISK.existingMeasures.map((m) => m.controlLevel)).toContain(
      "collective_protection",
    );
    expect(result.measure).not.toBeNull();
  });
});
