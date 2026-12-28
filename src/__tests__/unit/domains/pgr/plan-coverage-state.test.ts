import {
  riskPlanState,
  riskPlanStateGuidance,
  riskPlanStateLabel,
  summarizePlanCoverage,
} from "@/shared/domains/pgr/plan-coverage";

describe("riskPlanState", () => {
  it("tolerável sem medida vira só acompanhamento", () => {
    expect(riskPlanState("no_measure", "tolerable")).toBe("monitoring_only");
  });

  it("trivial sem medida vira sem ação exigida", () => {
    expect(riskPlanState("no_measure", "trivial")).toBe("no_action_required");
  });

  it("moderado ou acima sem medida continua sem medida", () => {
    expect(riskPlanState("no_measure", "moderate")).toBe("no_measure");
    expect(riskPlanState("no_measure", "substantial")).toBe("no_measure");
    expect(riskPlanState("no_measure", "intolerable")).toBe("no_measure");
  });

  it("as demais coberturas não mudam", () => {
    expect(riskPlanState("covered", "tolerable")).toBe("covered");
    expect(riskPlanState("incomplete", "moderate")).toBe("incomplete");
    expect(riskPlanState("not_assessed", null)).toBe("not_assessed");
  });
});

describe("rótulos e orientação do estado", () => {
  it("rótulos dos estados neutros e dos atuais", () => {
    expect(riskPlanStateLabel("monitoring_only")).toBe("Só acompanhamento");
    expect(riskPlanStateLabel("no_action_required")).toBe("Sem ação exigida");
    expect(riskPlanStateLabel("no_measure")).toBe("Sem medida");
  });

  it("orientação do tolerável com e sem data de revisão", () => {
    expect(riskPlanStateGuidance("monitoring_only", "2027-03-05")).toBe(
      "Não exige controle novo. Revise o risco até 05/03/2027.",
    );
    expect(riskPlanStateGuidance("monitoring_only", null)).toBe(
      "Não exige controle novo.",
    );
  });

  it("orientação do trivial", () => {
    expect(riskPlanStateGuidance("no_action_required", null)).toBe(
      "Fica registrado no inventário, sem medida nem prazo de revisão.",
    );
  });
});

describe("summarizePlanCoverage por estado", () => {
  it("conta os estados neutros separados de sem medida", () => {
    expect(
      summarizePlanCoverage([
        { planCoverage: "no_measure", result: "tolerable" },
        { planCoverage: "no_measure", result: "trivial" },
        { planCoverage: "no_measure", result: "moderate" },
      ]),
    ).toEqual({
      not_assessed: 0,
      no_measure: 1,
      incomplete: 0,
      covered: 0,
      monitoring_only: 1,
      no_action_required: 1,
    });
  });
});
