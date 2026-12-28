import {
  ACTION_PLAN_SUGGESTION_KIND,
  AI_SUGGESTION_ORIGIN_TYPES,
  actionPlanSuggestionSchema,
  aiSuggestionBlockedReason,
  INCIDENT_AI_SUGGESTION_BLOCKED_MESSAGE,
  parseActionPlanSuggestion,
  riskSuggestionContextSchema,
  sanitizeRiskSuggestionContext,
  suggestionInputSchema,
} from "@/shared/domains/safety/action-plan-suggestion";

/** Chaves de PII/dado médico que JAMAIS podem sair no input da IA. */
const FORBIDDEN_KEYS = [
  "employeeId",
  "employeeName",
  "fullName",
  "cpf",
  "rg",
  "matricula",
  "hospital",
  "witnesses",
  "investigationNotes",
  "injuryNatureCode",
  "injuryNatureDescription",
  "bodyPartCode",
  "bodyPartDescription",
  "causativeAgentCode",
  "causativeAgentDescription",
  "catNumber",
  "catIssuedAt",
  "orgId",
  "companyId",
  "id",
  "photos",
];

describe("action-plan-suggestion — kind", () => {
  it("usa o kind action_plan_suggestion (zero migration)", () => {
    expect(ACTION_PLAN_SUGGESTION_KIND).toBe("action_plan_suggestion");
  });
});

describe("action-plan-suggestion — incidente nunca vai à IA (revisão F12R, P2)", () => {
  it("só o risco aceita sugestão; incidente recusa com a mensagem do domínio", () => {
    expect([...AI_SUGGESTION_ORIGIN_TYPES]).toEqual(["risk"]);
    expect(aiSuggestionBlockedReason("risk")).toBeNull();
    expect(aiSuggestionBlockedReason("incident")).toBe(
      "A sugestão por IA não está disponível para planos de ação originados de incidentes.",
    );
    expect(INCIDENT_AI_SUGGESTION_BLOCKED_MESSAGE).toBe(
      aiSuggestionBlockedReason("incident"),
    );
    for (const origin of ["control_measure", "medical_communication", "desconhecida"])
      expect(aiSuggestionBlockedReason(origin)).toMatch(/não está disponível/);
  });

  it("o input do provedor não aceita incidente, nem mínimo (tipo + categoria + data)", () => {
    expect(
      suggestionInputSchema.safeParse({
        kind: "incident",
        type: "occupational_disease",
        category: "fatal",
        occurredOn: "2026-07-10",
      }).success,
    ).toBe(false);
  });
});

describe("action-plan-suggestion — allowlist do risco (não-PII)", () => {
  it("mantém só campos técnicos + ambiente do GES (títulos de função)", () => {
    const sanitized = sanitizeRiskSuggestionContext({
      agentType: "physical",
      description: "Ruído contínuo",
      hazard: "Ruído",
      sources: "Compressor",
      possibleInjuries: "PAIR",
      gesName: "GES A",
      processDescription: "Usinagem",
      environment: "Galpão; iluminação artificial",
      roleTitles: ["Operador", "Ajudante", ""],
      // proibido
      ...Object.fromEntries(FORBIDDEN_KEYS.map((k) => [k, "valor proibido"])),
    }) as Record<string, unknown>;
    for (const key of FORBIDDEN_KEYS) expect(sanitized).not.toHaveProperty(key);
    expect(sanitized.agentType).toBe("physical");
    expect(sanitized.roleTitles).toEqual(["Operador", "Ajudante"]);
  });

  it("o schema .strict() rejeita chave extra", () => {
    expect(
      riskSuggestionContextSchema.safeParse({
        kind: "risk",
        agentType: "physical",
        description: "Ruído",
        employeeId: "x",
      }).success,
    ).toBe(false);
  });
});

describe("action-plan-suggestion — output 5W2H", () => {
  const valid = {
    what: "Instalar enclausuramento",
    why: "Reduzir ruído",
    who: "SESMT",
    where: "Usinagem",
    how: "Barreira acústica",
    when: "2026-08-01",
    howMuch: 1500,
    priority: 2,
  };

  it("valida 5W2H completo", () => {
    expect(actionPlanSuggestionSchema.safeParse(valid).success).toBe(true);
  });

  it("aceita opcionais ausentes/nulos", () => {
    const parsed = parseActionPlanSuggestion({
      what: "A",
      why: "B",
      who: "C",
      where: "D",
      how: "E",
      when: null,
      howMuch: null,
      priority: null,
    });
    expect(parsed).not.toBeNull();
  });

  it("rejeita prioridade fora de 1–3", () => {
    expect(actionPlanSuggestionSchema.safeParse({ ...valid, priority: 5 }).success).toBe(
      false,
    );
    expect(actionPlanSuggestionSchema.safeParse({ ...valid, priority: 0 }).success).toBe(
      false,
    );
  });

  it("rejeita campo obrigatório vazio (5W)", () => {
    expect(actionPlanSuggestionSchema.safeParse({ ...valid, what: "" }).success).toBe(
      false,
    );
  });

  it("rejeita chave extra (strict)", () => {
    expect(
      actionPlanSuggestionSchema.safeParse({ ...valid, originId: "x" }).success,
    ).toBe(false);
  });

  it("parse de saída inválida do provedor devolve null (falha controlada)", () => {
    expect(parseActionPlanSuggestion(null)).toBeNull();
    expect(parseActionPlanSuggestion({ what: "só isso" })).toBeNull();
    expect(parseActionPlanSuggestion("texto solto")).toBeNull();
  });

  it("aceita saída aninhada em { plan: {...} }", () => {
    expect(parseActionPlanSuggestion({ plan: valid })).not.toBeNull();
  });
});
