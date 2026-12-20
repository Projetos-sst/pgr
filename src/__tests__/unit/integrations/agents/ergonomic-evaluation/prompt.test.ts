import {
  ERGONOMIC_EVALUATION_INSTRUCTIONS,
  buildErgonomicEvaluationPrompt,
  ergonomicEvaluationOutputSchema,
} from "@/shared/integrations/agents/ergonomic-evaluation/prompt";
import type { ErgonomicEvaluationFillContext } from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";

const CTX: ErgonomicEvaluationFillContext = {
  risk: {
    agentType: "ergonomic",
    hazard: "Levantamento manual de carga",
    description: "Transporte manual de chapas de madeira",
    sources: "Bancada de corte",
    exposureTime: "habitual",
    possibleInjuries: "Lombalgia",
  },
  ges: {
    name: "Carpintaria",
    processDescription: "Corte e montagem de formas",
    lighting: "Natural e artificial",
    ventilation: null,
    otherCharacteristics: null,
  },
  roles: [
    {
      title: "Carpinteiro",
      sector: "Obra",
      workSchedule: "44h semanais",
      description: "Corta e monta formas de madeira",
    },
  ],
};

describe("buildErgonomicEvaluationPrompt", () => {
  it("leva o risco, o GES e as funções com as atividades", () => {
    const prompt = buildErgonomicEvaluationPrompt(CTX);
    expect(prompt).toContain("Transporte manual de chapas de madeira");
    expect(prompt).toContain("Corte e montagem de formas");
    expect(prompt).toContain("Carpinteiro; setor Obra; jornada 44h semanais");
    expect(prompt).toContain("atividades: Corta e monta formas de madeira");
    expect(prompt).not.toContain("Ventilação");
  });

  it("não manda dado de pessoa", () => {
    expect(buildErgonomicEvaluationPrompt(CTX)).not.toMatch(
      /CPF|nome do trabalhador|funcionário|matrícula/i,
    );
  });
});

describe("instruções do agente ergonômico", () => {
  it("proíbe marcar adequado sem inspeção e inventar escore", () => {
    expect(ERGONOMIC_EVALUATION_INSTRUCTIONS).toMatch(/Nunca declare adequate/);
    expect(ERGONOMIC_EVALUATION_INSTRUCTIONS).toMatch(/Não invente escore/);
  });

  it("o schema aceita a lista de dimensões em texto livre", () => {
    const parsed = ergonomicEvaluationOutputSchema.safeParse({
      method: "RULA",
      dimensions: [{ dimension: "posture", adequacy: "inadequate", note: ["a", "b"] }],
    });
    expect(parsed.success).toBe(true);
  });

  it("manda citar a dimensão em português, sem nome técnico de campo", () => {
    expect(ERGONOMIC_EVALUATION_INSTRUCTIONS).toMatch(/nunca cite nome técnico de campo/);
  });
});
