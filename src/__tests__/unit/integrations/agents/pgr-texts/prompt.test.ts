import {
  PGR_TEXTS_INSTRUCTIONS,
  buildPgrTextsPrompt,
  pgrTextsOutputSchema,
} from "@/shared/integrations/agents/pgr-texts/prompt";
import type { PgrTextsFillContext } from "@/shared/domains/pgr/ai-pgr-texts-fill";

const CTX: PgrTextsFillContext = {
  company: { mainActivity: "Atendimento ao público", cnae: "8211-3/00", riskGrade: 1 },
  workUnit: { type: "branch", description: "Loja de rua" },
  ges: [{ name: "Atendimento", processDescription: "Recepção e caixa" }],
  roles: ["Atendente", "Assistente administrativo"],
};

describe("buildPgrTextsPrompt", () => {
  it("leva atividade, unidade, GES e funções, sem nome nem CNPJ da empresa", () => {
    const prompt = buildPgrTextsPrompt(CTX);
    expect(prompt).toContain("Atividade principal: Atendimento ao público");
    expect(prompt).toContain("Unidade do PGR: Filial");
    expect(prompt).toContain("Atendimento: Recepção e caixa");
    expect(prompt).toContain("Funções: Atendente, Assistente administrativo");
    expect(prompt).not.toMatch(/CNPJ:|Razão social|CPF:/);
  });

  it("mostra as alíneas normativas para o modelo não repetir", () => {
    expect(buildPgrTextsPrompt(CTX)).toContain(
      "f) acompanhar o controle dos riscos ocupacionais.",
    );
  });
});

describe("instruções do agente de textos do PGR", () => {
  it("manda usar {empresa} e proíbe inventar nome ou endereço", () => {
    expect(PGR_TEXTS_INSTRUCTIONS).toContain("{empresa}");
    expect(PGR_TEXTS_INSTRUCTIONS).toMatch(/Nunca invente nome, CNPJ, endereço/);
    expect(PGR_TEXTS_INSTRUCTIONS).toMatch(/Nunca cite programa extinto \(PPRA, PCMAT\)/);
  });

  it("proíbe inventar quem elabora o PGR e setor fora do contexto", () => {
    expect(PGR_TEXTS_INSTRUCTIONS).toMatch(/Não diga quem elabora o PGR nem cite SESMT/);
    expect(PGR_TEXTS_INSTRUCTIONS).toMatch(/Nunca escreva 'todos os setores'/);
  });

  it("exige os dois textos: resposta sem um deles é recusada e o modelo tenta de novo", () => {
    expect(pgrTextsOutputSchema.safeParse({ introduction: "Intro." }).success).toBe(
      false,
    );
    expect(
      pgrTextsOutputSchema.safeParse({ introduction: "Intro.", objectiveScope: " " })
        .success,
    ).toBe(false);
  });

  it("não deixa expandir GES errado", () => {
    expect(PGR_TEXTS_INSTRUCTIONS).toContain("GES é Grupo de Exposição Similar");
  });

  it("lista de parágrafos vira uma linha por parágrafo, sem numerar", () => {
    const parsed = pgrTextsOutputSchema.parse({
      introduction: "Intro.",
      objectiveScope: ["Um.", "Dois."],
    });
    expect(parsed.objectiveScope).toBe("Um.\nDois.");
  });
});
