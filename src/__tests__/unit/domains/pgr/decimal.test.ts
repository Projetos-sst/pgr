import {
  formatDecimalInput,
  normalizeMeasurementDecimal,
  normalizeMoneyDecimal,
} from "@/shared/domains/pgr/decimal";
import { controlMeasureInputSchema } from "@/shared/domains/pgr/control-measure";
import { gesInputSchema } from "@/shared/domains/pgr/ges";
import { formatMeasurement, suggestNr09Conclusion } from "@/shared/domains/pgr/nr09";
import { riskInputSchema } from "@/shared/domains/pgr/risk";
import { riskAssessmentInputSchema } from "@/shared/domains/pgr/risk-assessment";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

describe("normalizeMoneyDecimal", () => {
  it.each([
    ["150", "150"],
    ["150,00", "150.00"],
    ["150.00", "150.00"],
    ["1.500", "1500"],
    ["1.500,00", "1500.00"],
    ["12.345.678,90", "12345678.90"],
    ["0,5", "0.5"],
  ])("aceita %s e devolve %s", (input, expected) => {
    expect(normalizeMoneyDecimal(input)).toBe(expected);
  });

  it.each(["0.500", "1,500.00", "abc", "", "1,234,5", "12,345"])("recusa %s", (input) => {
    expect(normalizeMoneyDecimal(input)).toBeUndefined();
  });
});

describe("normalizeMeasurementDecimal", () => {
  it.each([
    ["150", "150"],
    ["150,00", "150.00"],
    ["150.00", "150.00"],
    ["1.500", "1.500"],
    ["87,5", "87.5"],
    ["0,5", "0.5"],
    ["0.500", "0.500"],
  ])("aceita %s e devolve %s", (input, expected) => {
    expect(normalizeMeasurementDecimal(input)).toBe(expected);
  });

  it.each(["1,500.00", "abc", "", "12.345.678,90", "-1", "1e3"])("recusa %s", (input) => {
    expect(normalizeMeasurementDecimal(input)).toBeUndefined();
  });
});

describe("formatDecimalInput", () => {
  it.each([
    [null, ""],
    [undefined, ""],
    ["", ""],
    ["1500.00", "1500,00"],
    ["0.5", "0,5"],
    ["87", "87"],
  ])("formata %s como %s", (input, expected) => {
    expect(formatDecimalInput(input)).toBe(expected);
  });
});

const measureBase = { controlLevel: "elimination", applicable: "false" };

describe("custo estimado da medida (dinheiro)", () => {
  it.each([
    ["150,00", "150.00"],
    ["150.00", "150.00"],
    ["1.500,00", "1500.00"],
    ["1.500", "1500"],
    ["  150  ", "150"],
  ])("aceita %s", (typed, saved) => {
    const parsed = controlMeasureInputSchema.safeParse({
      ...measureBase,
      actionCost: typed,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.actionCost).toBe(saved);
  });

  it.each(["", "   "])("trata %j como vazio", (typed) => {
    const parsed = controlMeasureInputSchema.safeParse({
      ...measureBase,
      actionCost: typed,
    });
    expect(parsed.data?.actionCost).toBeUndefined();
  });

  it("aceita a chave ausente", () => {
    const parsed = controlMeasureInputSchema.safeParse(measureBase);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.actionCost).toBeUndefined();
  });

  it.each(["0.500", "1,500.00", "abc"])("recusa %s com a mensagem em reais", (typed) => {
    const parsed = controlMeasureInputSchema.safeParse({
      ...measureBase,
      actionCost: typed,
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      "Digite um valor em reais, como 150,00",
    ]);
  });

  it("ida e volta: formatar o valor salvo e validar devolve o mesmo valor", () => {
    for (const saved of ["150", "150.00", "1500.00", "12345678.90"]) {
      const parsed = controlMeasureInputSchema.safeParse({
        ...measureBase,
        actionCost: formatDecimalInput(saved),
      });
      expect(parsed.data?.actionCost).toBe(saved);
    }
  });
});

const assessmentBase = {
  criterion: "quantitative",
  probability: "3",
  severity: "3",
  assessedAt: "2026-11-01",
  measuredUnit: "db_a",
};

describe("valor medido e limite da avaliação (NR-09)", () => {
  it("aceita vírgula no valor medido e no limite", () => {
    const parsed = riskAssessmentInputSchema.safeParse({
      ...assessmentBase,
      measuredValue: "87,5",
      toleranceLimitValue: "85",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.measuredValue).toBe("87.5");
    expect(parsed.data?.toleranceLimitValue).toBe("85");
  });

  it("aceita vírgula no limite de tolerância", () => {
    const parsed = riskAssessmentInputSchema.safeParse({
      ...assessmentBase,
      toleranceLimitValue: "85,5",
    });
    expect(parsed.data?.toleranceLimitValue).toBe("85.5");
  });

  it("trata vazio e chave ausente como indefinido", () => {
    const empty = riskAssessmentInputSchema.safeParse({
      ...assessmentBase,
      measuredUnit: "",
      measuredValue: "",
      toleranceLimitValue: " ",
    });
    expect(empty.success).toBe(true);
    expect(empty.data?.measuredValue).toBeUndefined();
    expect(empty.data?.toleranceLimitValue).toBeUndefined();

    const missing = riskAssessmentInputSchema.safeParse({
      ...assessmentBase,
      measuredUnit: undefined,
    });
    expect(missing.success).toBe(true);
    expect(missing.data?.measuredValue).toBeUndefined();
  });

  it("acusa as mensagens pt-BR do campo inválido", () => {
    const parsed = riskAssessmentInputSchema.safeParse({
      ...assessmentBase,
      measuredValue: "abc",
      toleranceLimitValue: "1,500.00",
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      "Digite o valor medido como número, por exemplo 87,5",
      "Digite o limite de tolerância como número, por exemplo 85",
    ]);
  });

  it("ida e volta sem alterar o valor", () => {
    const parsed = riskAssessmentInputSchema.safeParse({
      ...assessmentBase,
      measuredValue: formatDecimalInput("87.5"),
      toleranceLimitValue: formatDecimalInput("85"),
    });
    expect(parsed.data?.measuredValue).toBe("87.5");
    expect(parsed.data?.toleranceLimitValue).toBe("85");
  });
});

const riskBase = {
  gesId: UUID_A,
  agentType: "chemical",
  description: "Poeira de cimento",
  measurementUnit: "mg_m3",
};

describe("concentração do risco", () => {
  it("aceita 0,5 e grava com ponto", () => {
    const parsed = riskInputSchema.safeParse({
      ...riskBase,
      concentrationIntensity: "0,5",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.concentrationIntensity).toBe("0.5");
  });

  it("trata vazio e chave ausente como indefinido", () => {
    const empty = riskInputSchema.safeParse({ ...riskBase, concentrationIntensity: "" });
    expect(empty.success).toBe(true);
    expect(empty.data?.concentrationIntensity).toBeUndefined();
    const missing = riskInputSchema.safeParse(riskBase);
    expect(missing.success).toBe(true);
    expect(missing.data?.concentrationIntensity).toBeUndefined();
  });

  it("recusa texto com a mensagem pt-BR", () => {
    const parsed = riskInputSchema.safeParse({
      ...riskBase,
      concentrationIntensity: "abc",
    });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      "Digite a concentração como número, por exemplo 0,5",
    ]);
  });

  it("ida e volta sem alterar o valor", () => {
    const parsed = riskInputSchema.safeParse({
      ...riskBase,
      concentrationIntensity: formatDecimalInput("0.5"),
    });
    expect(parsed.data?.concentrationIntensity).toBe("0.5");
  });
});

const gesBase = { companyId: UUID_A, workUnitId: UUID_B, name: "GES Fictício" };

describe("pé-direito do GES", () => {
  it.each([
    ["2,50", "2.50"],
    ["2.5", "2.5"],
  ])("aceita %s", (typed, saved) => {
    const parsed = gesInputSchema.safeParse({ ...gesBase, ceilingHeight: typed });
    expect(parsed.data?.ceilingHeight).toBe(saved);
  });

  it("trata vazio e chave ausente como indefinido", () => {
    expect(
      gesInputSchema.safeParse({ ...gesBase, ceilingHeight: "" }).data?.ceilingHeight,
    ).toBeUndefined();
    expect(gesInputSchema.safeParse(gesBase).data?.ceilingHeight).toBeUndefined();
  });

  it("recusa texto só com a mensagem atual de pé-direito", () => {
    const parsed = gesInputSchema.safeParse({ ...gesBase, ceilingHeight: "abc" });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      "Pé-direito deve ser um número válido (ex: 2.50 ou 2,50)",
    ]);
  });

  it("recusa zero com a mensagem de maior que zero", () => {
    const parsed = gesInputSchema.safeParse({ ...gesBase, ceilingHeight: "0" });
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
      "Pé-direito deve ser maior que zero",
    ]);
  });
});

describe("NR-09 com vírgula", () => {
  it("exibe a medição com vírgula", () => {
    expect(formatMeasurement("87.5", "db_a")).toBe("87,5 dB(A)");
    expect(formatMeasurement(87.5, "db_a")).toBe("87,5 dB(A)");
    expect(formatMeasurement("87,5", "db_a")).toBe("87,5 dB(A)");
  });

  it("devolve null para texto não numérico", () => {
    expect(formatMeasurement("abc", "db_a")).toBeNull();
  });

  it("sugere acima do limite com 87,5 e limite 85, também com espaços", () => {
    const measurement = { measuredUnit: "db_a" as const };
    expect(
      suggestNr09Conclusion({
        ...measurement,
        measuredValue: "87,5",
        toleranceLimitValue: "85",
      }),
    ).toBe("above_limit");
    expect(
      suggestNr09Conclusion({
        ...measurement,
        measuredValue: " 87,5 ",
        toleranceLimitValue: " 85 ",
      }),
    ).toBe("above_limit");
    expect(
      suggestNr09Conclusion({
        ...measurement,
        measuredValue: "83,4",
        toleranceLimitValue: "85",
      }),
    ).toBe("below_limit");
  });
});
