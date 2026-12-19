import {
  CONTROL_MEASURE_INSTRUCTIONS,
  buildControlMeasurePrompt,
  controlMeasureOutputSchema,
} from "@/shared/integrations/agents/control-measure/prompt";
import type {
  ControlMeasureFillFocus,
  RiskControlContext,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";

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

describe("buildControlMeasurePrompt com foco", () => {
  const FOCUS: ControlMeasureFillFocus = {
    controlLevel: "collective_protection",
    status: "introduced",
    actionWhat: "Instalar enclausuramento acústico",
  };

  it("sem foco a mensagem é a de sempre", () => {
    expect(buildControlMeasurePrompt(CTX)).toBe(
      [
        "Proponha as medidas de controle para o risco ocupacional abaixo.",
        "",
        "- Grupo do agente: physical",
        "- Descrição do risco: Exposição a ruído contínuo acima de 85 dB(A)",
        "- Perigo: Ruído",
        "- Fontes geradoras: Esmerilhadeira",
        "- Possíveis lesões (genérico): Perda auditiva",
        "- GES: Setor de Solda",
        "- Descrição do processo: Soldagem MIG/MAG",
        "- Ambiente: Galpão industrial",
        "- Funções expostas: Soldador",
        "- Classificação vigente: Substancial (nível 15) — Plano de ação prioritário, com prazo curto e responsável definidos.",
        "- Medidas JÁ cadastradas (complemente, não repita): ppe (V — EPI): Fornecer protetor auricular",
        "- Medidas avaliadas como inviáveis (não proponha de novo): collective_protection (III — Controles de Engenharia (Proteção Coletiva)): Cabine fechada não cabe no galpão",
      ].join("\n"),
    );
  });

  it("pede exatamente uma medida no nível, com status e texto digitado", () => {
    const p = buildControlMeasurePrompt({ ...CTX, focus: FOCUS });
    const first = p.split("\n")[0] ?? "";
    expect(first).toContain("exatamente UMA medida");
    expect(first).toContain("collective_protection");
    expect(first).toContain("Introduzida");
    expect(p).toContain("- Já digitado — o quê: Instalar enclausuramento acústico");
    expect(p).toMatch(/acompanhamento/);
    expect(p).toMatch(/aferição/);
  });

  it("pede o nome do nível, não o código em inglês, na justificativa (a IA escrevia 'collective_protection')", () => {
    const first =
      buildControlMeasurePrompt({ ...CTX, focus: FOCUS }).split("\n")[0] ?? "";
    expect(first).toContain(
      "No campo 'controlLevel', devolva exatamente o código collective_protection",
    );
    expect(first).toContain(
      'cite o nível pelo nome ("III — Controles de Engenharia (Proteção Coletiva)"), nunca pelo código',
    );
  });

  it("com foco, lista as outras medidas do mesmo nível para não repetir", () => {
    const p = buildControlMeasurePrompt({
      ...CTX,
      existingMeasures: [
        {
          controlLevel: "collective_protection",
          text: "Barreira acústica",
          applicable: true,
        },
        { controlLevel: "ppe", text: "Fornecer protetor auricular", applicable: true },
      ],
      focus: FOCUS,
    });
    expect(p).toMatch(/Medidas JÁ cadastradas[^\n]*Barreira acústica/);
    expect(p).toMatch(/Medidas JÁ cadastradas[^\n]*Fornecer protetor auricular/);
  });

  it("com foco, não lista a própria medida em edição entre as já cadastradas", () => {
    const p = buildControlMeasurePrompt({
      ...CTX,
      existingMeasures: [
        {
          controlLevel: "collective_protection",
          text: "Instalar enclausuramento acústico",
          applicable: true,
        },
      ],
      focus: FOCUS,
    });
    expect(p).not.toContain("Medidas JÁ cadastradas");
    expect(p).toContain("Já digitado — o quê: Instalar enclausuramento acústico");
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
