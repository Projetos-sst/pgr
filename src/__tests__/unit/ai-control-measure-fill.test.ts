import {
  applyControlMeasureFill,
  controlMeasureFillFocusSchema,
  type ControlMeasureFillField,
  type SuggestedControlMeasure,
  withLevelNames,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";

const EMPTY: Record<ControlMeasureFillField, string> = {
  actionWhat: "",
  actionWhy: "",
  actionHow: "",
  actionTracking: "",
  actionMeasurement: "",
  monitoring: "",
};

const SUGGESTED: SuggestedControlMeasure = {
  controlLevel: "collective_protection",
  actionWhat: "Instalar enclausuramento",
  actionWhy: "Reduzir o ruído na fonte",
  actionHow: "Contratar projeto acústico",
  actionTracking: "Reunião mensal",
  actionMeasurement: "Dosimetria semestral",
  monitoring: undefined,
  justification: undefined,
};

describe("applyControlMeasureFill", () => {
  it("preenche todos os campos vazios que a IA devolveu", () => {
    const { values, filledFields } = applyControlMeasureFill(EMPTY, SUGGESTED);
    expect(values.actionWhat).toBe("Instalar enclausuramento");
    expect(values.actionMeasurement).toBe("Dosimetria semestral");
    expect(values.monitoring).toBe("");
    expect(filledFields).toEqual([
      "actionWhat",
      "actionWhy",
      "actionHow",
      "actionTracking",
      "actionMeasurement",
    ]);
  });

  it("preserva o que já foi digitado", () => {
    const { values, filledFields } = applyControlMeasureFill(
      { ...EMPTY, actionWhat: "Meu texto" },
      SUGGESTED,
    );
    expect(values.actionWhat).toBe("Meu texto");
    expect(filledFields).not.toContain("actionWhat");
  });

  it("limpa o campo com selo quando o novo preenchimento não traz texto para ele (ficava o texto do nível antigo)", () => {
    const current = {
      ...EMPTY,
      actionWhat: "Rodízio",
      actionTracking: "Texto do nível antigo",
    };
    const { values, filledFields } = applyControlMeasureFill(
      current,
      { ...SUGGESTED, actionTracking: undefined },
      new Set<ControlMeasureFillField>(["actionTracking"]),
    );
    expect(values.actionTracking).toBe("");
    expect(filledFields).not.toContain("actionTracking");
    expect(values.actionWhat).toBe("Rodízio");
  });

  it("trata só espaços como vazio", () => {
    const { values, filledFields } = applyControlMeasureFill(
      { ...EMPTY, actionHow: "   " },
      SUGGESTED,
    );
    expect(values.actionHow).toBe("Contratar projeto acústico");
    expect(filledFields).toContain("actionHow");
  });
});

describe("controlMeasureFillFocusSchema", () => {
  it("status vazio vira undefined", () => {
    const parsed = controlMeasureFillFocusSchema.parse({
      controlLevel: "ppe",
      status: "",
      actionWhat: "",
    });
    expect(parsed.status).toBeUndefined();
    expect(parsed.actionWhat).toBeUndefined();
  });

  it("aceita status válido", () => {
    const parsed = controlMeasureFillFocusSchema.parse({
      controlLevel: "ppe",
      status: "improved",
    });
    expect(parsed.status).toBe("improved");
  });

  it("recusa nível inválido", () => {
    expect(controlMeasureFillFocusSchema.safeParse({ controlLevel: "x" }).success).toBe(
      false,
    );
  });

  it("recusa texto acima de 2000 caracteres com mensagem em pt-BR", () => {
    const result = controlMeasureFillFocusSchema.safeParse({
      controlLevel: "ppe",
      actionHow: "a".repeat(2001),
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "A ação (como) deve ter no máximo 2000 caracteres.",
    );
  });
});

describe("withLevelNames", () => {
  it("troca o código do nível pelo nome que a tela mostra (a IA escrevia 'O nível administrative (IV — …)')", () => {
    const named = withLevelNames({
      ...SUGGESTED,
      actionWhy: "Complementa o collective_protection já instalado",
      justification:
        "O nível administrative (IV — Medidas Administrativas/Organização) cabe aqui; ppe só no fim.",
    });
    expect(named.justification).toBe(
      "O nível IV — Medidas Administrativas/Organização cabe aqui; V — EPI só no fim.",
    );
    expect(named.actionWhy).toBe(
      "Complementa o III — Controles de Engenharia (Proteção Coletiva) já instalado",
    );
    expect(named.controlLevel).toBe("collective_protection");
    expect(
      withLevelNames({ ...SUGGESTED, justification: "PPE só no fim." }).justification,
    ).toBe("V — EPI só no fim.");
    expect(named.monitoring).toBeUndefined();
  });
});
