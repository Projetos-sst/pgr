import {
  gesExposedWorkersInputSchema,
  resolveEffectiveExposed,
} from "@/shared/domains/pgr/exposed-workers";

describe("resolveEffectiveExposed", () => {
  it("sem informado vale o calculado", () => {
    expect(resolveEffectiveExposed({ computed: 8, informed: null })).toEqual({
      computed: 8,
      informed: null,
      effective: 8,
      adjusted: false,
    });
  });

  it("com informado vale o informado, mesmo menor ou igual ao calculado", () => {
    expect(resolveEffectiveExposed({ computed: 8, informed: 12 })).toEqual({
      computed: 8,
      informed: 12,
      effective: 12,
      adjusted: true,
    });
    expect(resolveEffectiveExposed({ computed: 8, informed: 3 }).effective).toBe(3);
  });

  it("calculado zero sem informado fica zero", () => {
    expect(resolveEffectiveExposed({ computed: 0, informed: null }).effective).toBe(0);
  });
});

describe("gesExposedWorkersInputSchema", () => {
  const reason = "Turnos alternados e terceiros";

  it("aceita inteiro positivo com justificativa de ao menos 10 caracteres", () => {
    const parsed = gesExposedWorkersInputSchema.safeParse({ informed: 12, reason });
    expect(parsed.success).toBe(true);
  });

  it("apara a justificativa", () => {
    const parsed = gesExposedWorkersInputSchema.safeParse({
      informed: 12,
      reason: `  ${reason}  `,
    });
    expect(parsed.success && parsed.data.reason).toBe(reason);
  });

  it.each([0, -1, 1.5, "abc", null])("recusa valor %p", (informed) => {
    expect(gesExposedWorkersInputSchema.safeParse({ informed, reason }).success).toBe(
      false,
    );
  });

  it("recusa justificativa curta, só com espaços ou ausente", () => {
    expect(
      gesExposedWorkersInputSchema.safeParse({ informed: 5, reason: "curta" }).success,
    ).toBe(false);
    expect(
      gesExposedWorkersInputSchema.safeParse({ informed: 5, reason: "          x   " })
        .success,
    ).toBe(false);
    expect(gesExposedWorkersInputSchema.safeParse({ informed: 5 }).success).toBe(false);
  });
});
