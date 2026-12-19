import {
  OBSERVED_RISKS,
  riskKey,
  type ObservedRiskGroup,
} from "@/shared/domains/pgr/risk-agent-catalog";

describe("OBSERVED_RISKS", () => {
  it("cobre os 6 grupos esperados", () => {
    expect(OBSERVED_RISKS.map((g: ObservedRiskGroup) => g.agentType)).toEqual([
      "physical",
      "chemical",
      "biological",
      "ergonomic",
      "accident",
      "psychosocial",
    ]);
  });

  it("não repete chave de risco", () => {
    const keys = OBSERVED_RISKS.flatMap((g) =>
      g.hazards.map((hazard) => riskKey({ agentType: g.agentType, hazard })),
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("lista os perigos exatos do grupo psicossocial", () => {
    const group = OBSERVED_RISKS.find((g) => g.agentType === "psychosocial");
    expect(group?.hazards).toEqual([
      "Sobrecarga de trabalho",
      "Baixa autonomia",
      "Assédio",
      "Turno noturno",
      "Trabalho isolado",
    ]);
  });
});

describe("riskKey", () => {
  it("ignora acento, caixa, espaços repetidos e pontuação final", () => {
    expect(riskKey({ agentType: "physical", hazard: "  RUÍDO   contínuo. " })).toBe(
      riskKey({ agentType: "physical", hazard: "ruido continuo" }),
    );
  });

  it("usa a descrição quando não há perigo", () => {
    expect(riskKey({ agentType: "physical", description: "Calor." })).toBe(
      riskKey({ agentType: "physical", hazard: "calor" }),
    );
  });

  it("separa grupos diferentes com o mesmo texto", () => {
    expect(riskKey({ agentType: "physical", hazard: "Ruído" })).not.toBe(
      riskKey({ agentType: "chemical", hazard: "Ruído" }),
    );
  });
});
