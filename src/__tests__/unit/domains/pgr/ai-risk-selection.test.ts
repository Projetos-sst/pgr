import {
  acceptSuggestedRisksInputSchema,
  dropKnownRisks,
  matchSelectedRisks,
  suggestRisksInputSchema,
  type ModelRiskItem,
  type SelectedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";

const RUIDO: SelectedRisk = { agentType: "physical", hazard: "Ruído" };
const CALOR: SelectedRisk = { agentType: "physical", hazard: "Calor" };
const POSTURA: SelectedRisk = { agentType: "ergonomic", hazard: "Postura inadequada" };
const SELECTED: SelectedRisk[] = [RUIDO, CALOR, POSTURA];

const raw = (description: string, extra: Partial<ModelRiskItem> = {}): ModelRiskItem => ({
  agentType: "physical",
  description,
  ...extra,
});

describe("suggestRisksInputSchema", () => {
  it("assume listas vazias sem corpo", () => {
    expect(suggestRisksInputSchema.parse({})).toEqual({ selected: [], drafts: [] });
  });

  it("unifica marcados repetidos pela chave", () => {
    const data = suggestRisksInputSchema.parse({
      selected: [
        { agentType: "physical", hazard: "Ruído" },
        { agentType: "physical", hazard: " ruído. " },
      ],
    });
    expect(data.selected).toHaveLength(1);
  });

  it("tolera cartão em branco nos rascunhos", () => {
    const data = suggestRisksInputSchema.parse({
      drafts: [{ agentType: "", hazard: "", description: "" }],
    });
    expect(data.drafts).toEqual([
      { agentType: undefined, hazard: undefined, description: undefined },
    ]);
  });

  it("recusa mais de 12 marcados com a mensagem do teto", () => {
    const selected = Array.from({ length: 13 }, (_, i) => ({
      agentType: "physical",
      hazard: `Risco ${i}`,
    }));
    const res = suggestRisksInputSchema.safeParse({ selected });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.message).toBe("Marque no máximo 12 riscos por geração.");
  });

  it("recusa mais de 12 rascunhos com a mensagem do teto", () => {
    const drafts = Array.from({ length: 13 }, (_, i) => ({ hazard: `Risco ${i}` }));
    const res = suggestRisksInputSchema.safeParse({ drafts });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.message).toBe(
      "Mantenha no máximo 12 riscos na revisão.",
    );
  });
});

describe("acceptSuggestedRisksInputSchema", () => {
  it("recusa mais de 12 com a mensagem do teto", () => {
    const suggestions = Array.from({ length: 13 }, () => ({
      agentType: "physical",
      description: "Ruído",
    }));
    const res = acceptSuggestedRisksInputSchema.safeParse({ suggestions });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.message).toBe("Salve no máximo 12 riscos por vez.");
  });
});

describe("matchSelectedRisks", () => {
  it("casa todos pelo número do item, mesmo fora de ordem", () => {
    const res = matchSelectedRisks(SELECTED, [
      raw("Postura", { item: "3", agentType: "ergonomic" }),
      raw("Ruído detalhado", { item: "1" }),
      raw("Calor detalhado", { item: "2" }),
    ]);
    expect(res.missing).toEqual([]);
    expect(res.suggestions.map((s) => s.hazard)).toEqual([
      "Ruído",
      "Calor",
      "Postura inadequada",
    ]);
    expect(res.suggestions[0]?.description).toBe("Ruído detalhado");
  });

  it("prefere o perigo devolvido ao número quando o modelo numera errado", () => {
    const res = matchSelectedRisks(
      [RUIDO, CALOR],
      [
        raw("Calor do galpão", { item: "1", hazard: "Calor" }),
        raw("Ruído da serra", { item: "2", hazard: "Ruído" }),
      ],
    );
    expect(res.suggestions.map((s) => [s.hazard, s.description])).toEqual([
      ["Ruído", "Ruído da serra"],
      ["Calor", "Calor do galpão"],
    ]);
    expect(res.missing).toEqual([]);
  });

  it("devolve os não casados em missing", () => {
    const res = matchSelectedRisks(SELECTED, [raw("Ruído detalhado", { item: "1" })]);
    expect(res.suggestions).toHaveLength(1);
    expect(res.missing).toEqual([CALOR, POSTURA]);
  });

  it("casa sem número pela chave do risco", () => {
    const res = matchSelectedRisks(SELECTED, [
      raw("Postura", { agentType: "ergonomic", hazard: "postura inadequada" }),
      raw("Calor", { hazard: "Calor" }),
    ]);
    expect(res.suggestions.map((s) => s.hazard)).toEqual(["Calor", "Postura inadequada"]);
    expect(res.missing).toEqual([RUIDO]);
  });

  it("casa pelo texto do perigo mesmo com o grupo errado", () => {
    const res = matchSelectedRisks(
      [RUIDO],
      [raw("Barulho", { agentType: "accident", hazard: "Ruído" })],
    );
    expect(res.suggestions[0]).toMatchObject({ agentType: "physical", hazard: "Ruído" });
    expect(res.missing).toEqual([]);
  });

  it("descarta item extra", () => {
    const res = matchSelectedRisks(
      [RUIDO],
      [
        raw("Ruído", { item: "1" }),
        raw("Outro risco qualquer", { item: "2", hazard: "Outro" }),
      ],
    );
    expect(res.suggestions).toHaveLength(1);
    expect(res.missing).toEqual([]);
  });

  it("não usa o mesmo número duas vezes", () => {
    const res = matchSelectedRisks(SELECTED, [
      raw("Ruído A", { item: "1" }),
      raw("Ruído B", { item: "1" }),
    ]);
    expect(res.suggestions).toHaveLength(1);
    expect(res.suggestions[0]?.description).toBe("Ruído A");
    expect(res.missing).toHaveLength(2);
  });
});

describe("dropKnownRisks", () => {
  it("tira repetidos dos já conhecidos e da própria resposta", () => {
    const res = dropKnownRisks(
      [
        { agentType: "physical", hazard: "Ruído" },
        { agentType: "physical", hazard: "Calor" },
        { agentType: "physical", hazard: "calor." },
        { agentType: "chemical", hazard: "Ruído" },
      ],
      [{ agentType: "physical", hazard: "ruído" }],
    );
    expect(res).toEqual([
      { agentType: "physical", hazard: "Calor" },
      { agentType: "chemical", hazard: "Ruído" },
    ]);
  });
});
