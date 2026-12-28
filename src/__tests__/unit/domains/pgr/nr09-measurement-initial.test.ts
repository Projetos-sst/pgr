import { measurementAssessmentInitial } from "@/shared/domains/pgr/nr09";

const current = {
  probability: 4,
  severity: 3,
  uncertaintyDegree: 1,
  evaluationMethod: "NHO-01 (ruído)",
  measuredUnit: "db_a",
  toleranceLimit: "NR-15 Anexo 1",
  toleranceLimitValue: "85",
  measuredValue: "70",
  nr09Conclusion: "below_limit",
};

describe("measurementAssessmentInitial", () => {
  it("herda da vigente sem herdar valor medido nem conclusão", () => {
    const initial = measurementAssessmentInitial(current, "2026-12-19");

    expect(initial).toEqual({
      criterion: "quantitative",
      assessedAt: "2026-12-19",
      probability: 4,
      severity: 3,
      uncertaintyDegree: 1,
      evaluationMethod: "NHO-01 (ruído)",
      measuredUnit: "db_a",
      toleranceLimit: "NR-15 Anexo 1",
      toleranceLimitValue: "85",
    });
    expect(initial).not.toHaveProperty("measuredValue");
    expect(initial).not.toHaveProperty("nr09Conclusion");
  });

  it("sem unidade na vigente usa a unidade cadastrada no risco (antes vinha '— selecione —')", () => {
    const initial = measurementAssessmentInitial(
      { ...current, measuredUnit: null },
      "2026-12-19",
      "db_a",
    );
    expect(initial.measuredUnit).toBe("db_a");
    expect(measurementAssessmentInitial(null, "2026-12-19", "db_a")).toEqual({
      criterion: "quantitative",
      assessedAt: "2026-12-19",
      measuredUnit: "db_a",
    });
  });

  it("a unidade da vigente vale mais que a do risco", () => {
    expect(measurementAssessmentInitial(current, "2026-12-19", "ppm").measuredUnit).toBe(
      "db_a",
    );
  });

  it("sem vigente devolve só critério e data", () => {
    expect(measurementAssessmentInitial(null, "2026-12-19")).toEqual({
      criterion: "quantitative",
      assessedAt: "2026-12-19",
    });
  });
});
