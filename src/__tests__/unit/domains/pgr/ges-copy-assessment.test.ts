import { buildCopiedAssessment } from "@/shared/domains/pgr/assessment-validation";
import type { RiskAssessment } from "@/shared/db/schema/risks";

const source: RiskAssessment = {
  id: "assessment-src",
  orgId: "org-a",
  riskId: "risk-src",
  criterion: "quantitative",
  probability: 4,
  severity: 3,
  riskLevel: 12,
  uncertaintyDegree: 1,
  toleranceLimit: "85 dB(A)",
  result: "high",
  evaluationMethod: "Dosimetria",
  measuredValue: "88.5",
  measuredUnit: "db_a",
  toleranceLimitValue: "85",
  nr09Conclusion: "above_limit",
  activityInProgress: true,
  immediateAction: "provisional_measure",
  immediateActionDescription: "Enclausuramento provisório da serra",
  assessedAt: "2025-03-01",
  pendingValidation: false,
  validatedAt: null,
  validatedBy: null,
  createdAt: new Date("2025-03-01T00:00:00Z"),
  updatedAt: new Date("2025-03-01T00:00:00Z"),
};

describe("buildCopiedAssessment", () => {
  const copy = buildCopiedAssessment(source, { orgId: "org-a", riskId: "risk-dst" });

  it("keeps only criterion, severity, probability, level and uncertainty", () => {
    expect(Object.keys(copy).sort()).toEqual(
      [
        "criterion",
        "orgId",
        "pendingValidation",
        "probability",
        "riskId",
        "riskLevel",
        "severity",
        "uncertaintyDegree",
      ].sort(),
    );
    expect(copy).toMatchObject({
      riskId: "risk-dst",
      criterion: "quantitative",
      probability: 4,
      severity: 3,
      riskLevel: 12,
      uncertaintyDegree: 1,
    });
  });

  it("drops measurements, conclusion, result and ids", () => {
    for (const key of [
      "measuredValue",
      "measuredUnit",
      "toleranceLimitValue",
      "nr09Conclusion",
      "evaluationMethod",
      "toleranceLimit",
      "result",
      "id",
      "assessedAt",
      "activityInProgress",
      "immediateAction",
      "immediateActionDescription",
    ]) {
      expect(copy).not.toHaveProperty(key);
    }
  });

  it("marks the copy as pending validation", () => {
    expect(copy.pendingValidation).toBe(true);
  });
});
