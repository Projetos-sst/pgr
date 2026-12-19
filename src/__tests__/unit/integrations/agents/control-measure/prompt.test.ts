import {
  CONTROL_MEASURE_INSTRUCTIONS,
  buildControlMeasurePrompt,
  controlMeasureOutputSchema,
} from "@/shared/integrations/agents/control-measure/prompt";
import type { RiskControlContext } from "@/shared/domains/pgr/ai-control-measure-suggestion";

const CTX: RiskControlContext = {
  agentType: "physical",
  hazard: "Ruído",
  description: "Exposição a ruído contínuo acima de 85 dB(A)",
  sources: "Esmerilhadeira",
  possibleInjuries: "Perda auditiva",
  gesName: "Setor de Solda",
  processDescription: "Soldagem MIG/MAG",
  environment: "Galpão industrial",
  roleTitles: ["Soldador"],
  classification: "substantial",
  riskLevel: 15,
  existingMeasures: [
    { controlLevel: "ppe", text: "Fornecer protetor auricular", applicable: true },
    {
      controlLevel: "collective_protection",
      text: "Cabine fechada não cabe no galpão",
      applicable: false,
    },
  ],
};

describe("buildControlMeasurePrompt", () => {
  it("inclui o risco, o ambiente e os títulos de função", () => {
    const p = buildControlMeasurePrompt(CTX);
    expect(p).toContain("Exposição a ruído contínuo acima de 85 dB(A)");
    expect(p).toContain("Galpão industrial");
    expect(p).toContain("Soldador");
  });

  /**
   * A orientação normativa da classificação entra porque é a regra que a própria
   * plataforma aplica — a medida proposta tem de ser coerente com o que já se exige.
   */
  it("leva a classificação vigente com a orientação normativa", () => {
    const p = buildControlMeasurePrompt(CTX);
    expect(p).toContain("Substancial");
    expect(p).toContain("nível 15");
    expect(p).toMatch(/Plano de ação prioritário/);
  });

  it("lista as medidas já cadastradas, para complementar sem repetir", () => {
    expect(buildControlMeasurePrompt(CTX)).toMatch(
      /JÁ cadastradas[\s\S]*ppe[\s\S]*Fornecer protetor auricular/,
    );
  });

  it("separa a medida avaliada como inviável, para a IA não propor de novo", () => {
    const prompt = buildControlMeasurePrompt(CTX);
    expect(prompt).toMatch(
      /avaliadas como inviáveis \(não proponha de novo\): collective_protection[^\n]*Cabine fechada/,
    );
    expect(prompt).not.toMatch(/JÁ cadastradas[^\n]*Cabine fechada/);
  });

  it("omite linha de campo ausente em vez de mandar rótulo vazio", () => {
    const p = buildControlMeasurePrompt({
      ...CTX,
      hazard: null,
      environment: null,
      classification: null,
      existingMeasures: [],
    });
    expect(p).not.toContain("Perigo:");
    expect(p).not.toContain("Ambiente:");
    expect(p).not.toContain("Classificação vigente:");
    expect(p).not.toContain("JÁ cadastradas");
  });
});

describe("CONTROL_MEASURE_INSTRUCTIONS", () => {
  it("ancora na hierarquia da NR-01 e põe EPI por último", () => {
    expect(CONTROL_MEASURE_INSTRUCTIONS).toContain("NR-01");
    expect(CONTROL_MEASURE_INSTRUCTIONS).toMatch(/EPI é o último recurso/);
  });

  it("pede o porquê da ação ligado ao risco", () => {
    expect(CONTROL_MEASURE_INSTRUCTIONS).toMatch(/'actionWhy'/);
  });

  it("proíbe definir responsável e prazo", () => {
    expect(CONTROL_MEASURE_INSTRUCTIONS).toMatch(/Não defina responsável nem prazo/);
  });
});

describe("controlMeasureOutputSchema", () => {
  it("aceita o porquê da ação na resposta do modelo", () => {
    const parsed = controlMeasureOutputSchema.parse({
      measures: [
        { controlLevel: "ppe", actionWhat: "a", actionHow: "b", actionWhy: "c" },
      ],
    });
    expect(parsed.measures[0]?.actionWhy).toBe("c");
  });

  it("não leva dado pessoal ao prompt", () => {
    expect(buildControlMeasurePrompt(CTX)).not.toMatch(/CPF|nome do trabalhador/i);
  });
});
