/**
 * Condições crônicas (NOB-143): validação (CID-10 só no formato, data não futura, limites) e a
 * periodicidade de acompanhamento, que só vale confirmada por médico. Fictício.
 */
import {
  checkPeriodicityConfirmation,
  chronicConditionInputSchema,
  effectiveFollowUpPeriodicity,
  keepsPeriodicityConfirmation,
  periodicityConfirmationSchema,
} from "@/shared/domains/medicine/chronic-conditions";

describe("chronicConditionInputSchema", () => {
  it("aceita o mínimo e aplica os padrões (situação ativa, opcionais nulos)", () => {
    expect(
      chronicConditionInputSchema.parse({ description: "  Condição fictícia " }),
    ).toEqual({
      description: "Condição fictícia",
      icd10Code: null,
      diagnosedOn: null,
      status: "active",
      notes: null,
      followUpPeriodicityMonths: null,
    });
  });

  it("CID-10: normaliza caixa, valida só o formato e trata vazio como ausente", () => {
    const ok = chronicConditionInputSchema.parse({
      description: "X",
      icd10Code: " e11.9 ",
    });
    expect(ok.icd10Code).toBe("E11.9");
    expect(
      chronicConditionInputSchema.parse({ description: "X", icd10Code: "U07.1" })
        .icd10Code,
    ).toBe("U07.1");
    expect(
      chronicConditionInputSchema.parse({ description: "X", icd10Code: "" }).icd10Code,
    ).toBeNull();
    for (const bad of ["E1", "11E", "E11.", "E11.123", "diabetes"])
      expect(
        chronicConditionInputSchema.safeParse({ description: "X", icd10Code: bad })
          .success,
      ).toBe(false);
  });

  it("data do diagnóstico: formato válido e nunca no futuro", () => {
    expect(
      chronicConditionInputSchema.safeParse({
        description: "X",
        diagnosedOn: "2020-02-30",
      }).success,
    ).toBe(false);
    expect(
      chronicConditionInputSchema.safeParse({
        description: "X",
        diagnosedOn: "2999-01-01",
      }).success,
    ).toBe(false);
    expect(
      chronicConditionInputSchema.parse({ description: "X", diagnosedOn: "2020-02-29" })
        .diagnosedOn,
    ).toBe("2020-02-29");
  });

  it("periodicidade: inteiro de 1 a 60 meses, texto numérico aceito, vazio = sem sugestão", () => {
    const parse = (v: unknown) =>
      chronicConditionInputSchema.safeParse({
        description: "X",
        followUpPeriodicityMonths: v,
      });
    expect(parse("6")).toMatchObject({
      success: true,
      data: { followUpPeriodicityMonths: 6 },
    });
    expect(parse("")).toMatchObject({
      success: true,
      data: { followUpPeriodicityMonths: null },
    });
    for (const bad of [0, 61, 2.5, "abc", -1]) expect(parse(bad).success).toBe(false);
  });

  it("recusa descrição vazia, situação inválida, campo desconhecido e texto longo", () => {
    for (const input of [
      { description: "   " },
      { description: "X", status: "cured" },
      { description: "X", aptitude: "fit" },
      { description: "x".repeat(501) },
      { description: "X", notes: "x".repeat(5001) },
    ])
      expect(chronicConditionInputSchema.safeParse(input).success).toBe(false);
  });
});

describe("periodicidade de acompanhamento (só vale confirmada)", () => {
  it("sugestão sem confirmação não vale; confirmada vale", () => {
    expect(
      effectiveFollowUpPeriodicity({
        followUpPeriodicityMonths: 6,
        periodicityConfirmedAt: null,
      }),
    ).toBeNull();
    expect(
      effectiveFollowUpPeriodicity({
        followUpPeriodicityMonths: 6,
        periodicityConfirmedAt: new Date("2026-12-01T12:00:00Z"),
      }),
    ).toBe(6);
    expect(
      effectiveFollowUpPeriodicity({
        followUpPeriodicityMonths: null,
        periodicityConfirmedAt: null,
      }),
    ).toBeNull();
  });

  it("editar mantém a confirmação só se o valor não mudar", () => {
    const confirmed = {
      followUpPeriodicityMonths: 6,
      periodicityConfirmedAt: "2026-12-01T12:00:00Z",
    };
    expect(keepsPeriodicityConfirmation(confirmed, 6)).toBe(true);
    expect(keepsPeriodicityConfirmation(confirmed, 3)).toBe(false);
    expect(keepsPeriodicityConfirmation(confirmed, null)).toBe(false);
    expect(
      keepsPeriodicityConfirmation(
        { followUpPeriodicityMonths: 6, periodicityConfirmedAt: null },
        6,
      ),
    ).toBe(false);
  });

  it("confirmação: exige sugestão e o mesmo valor registrado", () => {
    const current = { followUpPeriodicityMonths: 6, periodicityConfirmedAt: null };
    expect(checkPeriodicityConfirmation(current, 6)).toEqual({ ok: true });
    expect(checkPeriodicityConfirmation(current, 12)).toEqual({
      ok: false,
      reason: "value_changed",
    });
    expect(
      checkPeriodicityConfirmation(
        { followUpPeriodicityMonths: null, periodicityConfirmedAt: null },
        6,
      ),
    ).toEqual({ ok: false, reason: "no_suggestion" });
    expect(periodicityConfirmationSchema.safeParse({}).success).toBe(false);
    expect(
      periodicityConfirmationSchema.parse({ followUpPeriodicityMonths: "12" }),
    ).toEqual({ followUpPeriodicityMonths: 12 });
  });
});
