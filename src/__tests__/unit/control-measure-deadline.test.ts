import {
  deadlineHint,
  deadlineNeedsJustification,
  measureReviewDays,
  suggestMeasureDeadline,
} from "@/shared/domains/pgr/control-measure-deadline";

describe("suggestMeasureDeadline", () => {
  it("usa hoje para risco intolerável", () => {
    expect(suggestMeasureDeadline("intolerable", "2026-03-10")).toBe("2026-03-10");
  });

  it("usa 30 dias para risco substancial", () => {
    expect(suggestMeasureDeadline("substantial", "2026-03-10")).toBe("2026-04-09");
  });

  it("usa 90 dias para risco moderado", () => {
    expect(suggestMeasureDeadline("moderate", "2026-03-10")).toBe("2026-06-08");
  });

  it("não sugere prazo de ação para risco tolerável", () => {
    expect(suggestMeasureDeadline("tolerable", "2026-03-10")).toBeNull();
  });

  it("não sugere prazo para risco trivial", () => {
    expect(suggestMeasureDeadline("trivial", "2026-03-10")).toBeNull();
  });

  it("não sugere prazo sem avaliação", () => {
    expect(suggestMeasureDeadline(null, "2026-03-10")).toBeNull();
  });

  it("vira o mês corretamente", () => {
    expect(suggestMeasureDeadline("substantial", "2026-01-28")).toBe("2026-02-27");
  });

  it("vira o ano corretamente", () => {
    expect(suggestMeasureDeadline("substantial", "2026-12-19")).toBe("2027-01-18");
    expect(suggestMeasureDeadline("moderate", "2026-12-19")).toBe("2027-03-19");
  });
});

describe("measureReviewDays", () => {
  it("revisa o tolerável em 180 dias e os demais não têm revisão", () => {
    expect(measureReviewDays("tolerable")).toBe(180);
    expect(measureReviewDays("moderate")).toBeNull();
    expect(measureReviewDays("trivial")).toBeNull();
    expect(measureReviewDays(null)).toBeNull();
  });
});

describe("deadlineHint", () => {
  it("devolve o texto por classificação", () => {
    expect(deadlineHint("intolerable")).toBe(
      "Risco intolerável: ação imediata (prazo padrão do sistema).",
    );
    expect(deadlineHint("substantial")).toBe("Prazo padrão do sistema: 30 dias.");
    expect(deadlineHint("moderate")).toBe("Prazo padrão do sistema: 90 dias.");
    expect(deadlineHint("tolerable")).toBe(
      "Risco tolerável: não exige controle novo; revise em até 180 dias.",
    );
    expect(deadlineHint("trivial")).toBe(
      "Risco trivial: sem prazo. O risco continua no inventário.",
    );
    expect(deadlineHint(null)).toBeNull();
  });
});

describe("deadlineNeedsJustification", () => {
  const base = { suggested: "2026-04-09", stored: null, isUpdate: false };

  it("criação: exige quando difere da sugestão", () => {
    expect(deadlineNeedsJustification({ ...base, submitted: "2026-05-01" })).toBe(true);
  });

  it("criação: não exige quando igual à sugestão, vazio ou sem sugestão", () => {
    expect(deadlineNeedsJustification({ ...base, submitted: "2026-04-09" })).toBe(false);
    expect(deadlineNeedsJustification({ ...base, submitted: "" })).toBe(false);
    expect(deadlineNeedsJustification({ ...base, submitted: null })).toBe(false);
    expect(
      deadlineNeedsJustification({ ...base, suggested: null, submitted: "2026-05-01" }),
    ).toBe(false);
  });

  it("edição: compara com o prazo salvo", () => {
    const update = { ...base, isUpdate: true, stored: "2026-05-01" };
    expect(deadlineNeedsJustification({ ...update, submitted: "2026-05-01" })).toBe(
      false,
    );
    expect(deadlineNeedsJustification({ ...update, submitted: "2026-04-09" })).toBe(true);
  });

  it("edição sem prazo salvo aplica a regra da criação", () => {
    const update = { ...base, isUpdate: true };
    expect(deadlineNeedsJustification({ ...update, submitted: "2026-05-01" })).toBe(true);
    expect(deadlineNeedsJustification({ ...update, submitted: "2026-04-09" })).toBe(
      false,
    );
  });
});
