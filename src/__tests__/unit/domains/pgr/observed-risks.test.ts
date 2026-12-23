import {
  OBSERVED_RISKS,
  RISK_AGENT_CATALOG,
  riskKey,
  type ObservedRiskGroup,
} from "@/shared/domains/pgr/risk-agent-catalog";

describe("OBSERVED_RISKS", () => {
  it("cobre os 7 grupos do catálogo", () => {
    expect(OBSERVED_RISKS.map((g: ObservedRiskGroup) => g.agentType)).toEqual([
      "physical",
      "chemical",
      "biological",
      "ergonomic",
      "mechanical",
      "accident",
      "psychosocial",
    ]);
  });

  it("deriva os perigos dos nomes do catálogo", () => {
    for (const group of OBSERVED_RISKS) {
      expect(group.hazards).toEqual(
        RISK_AGENT_CATALOG[group.agentType].map((agent) => agent.name),
      );
    }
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
      "Assédio e violência no trabalho",
      "Baixa autonomia",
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
