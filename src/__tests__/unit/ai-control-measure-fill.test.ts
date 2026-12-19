import {
  applyControlMeasureFill,
  controlMeasureFillFocusSchema,
  pickMeasureForLevel,
  type ControlMeasureFillField,
  type SuggestedControlMeasure,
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

  it("trata só espaços como vazio", () => {
    const { values, filledFields } = applyControlMeasureFill(
      { ...EMPTY, actionHow: "   " },
      SUGGESTED,
    );
    expect(values.actionHow).toBe("Contratar projeto acústico");
    expect(filledFields).toContain("actionHow");
  });
});

describe("pickMeasureForLevel", () => {
  it("devolve a primeira medida do nível pedido", () => {
    const other: SuggestedControlMeasure = { ...SUGGESTED, controlLevel: "ppe" };
    expect(pickMeasureForLevel([other, SUGGESTED], "collective_protection")).toBe(
      SUGGESTED,
    );
  });

  it("devolve null sem medida no nível", () => {
    expect(pickMeasureForLevel([SUGGESTED], "ppe")).toBeNull();
    expect(pickMeasureForLevel([], "ppe")).toBeNull();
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
