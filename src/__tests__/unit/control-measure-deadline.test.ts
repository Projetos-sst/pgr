import {
  MEASURE_DEADLINE_DAYS,
  suggestMeasureDeadline,
} from "@/shared/domains/pgr/control-measure-deadline";

describe("suggestMeasureDeadline", () => {
  it("usa 7 dias para risco intolerável", () => {
    expect(suggestMeasureDeadline("intolerable", "2026-03-10")).toBe("2026-03-17");
  });

  it("usa 30 dias para risco substancial", () => {
    expect(suggestMeasureDeadline("substantial", "2026-03-10")).toBe("2026-04-09");
  });

  it("usa 90 dias para risco moderado", () => {
    expect(suggestMeasureDeadline("moderate", "2026-03-10")).toBe("2026-06-08");
  });

  it("usa 180 dias para risco tolerável", () => {
    expect(suggestMeasureDeadline("tolerable", "2026-03-10")).toBe("2026-09-06");
  });

  it("não sugere prazo para risco trivial", () => {
    expect(suggestMeasureDeadline("trivial", "2026-03-10")).toBeNull();
  });

  it("não sugere prazo sem avaliação", () => {
    expect(suggestMeasureDeadline(null, "2026-03-10")).toBeNull();
  });

  it("vira o mês corretamente", () => {
    expect(suggestMeasureDeadline("intolerable", "2026-01-28")).toBe("2026-02-04");
  });

  it("vira o ano corretamente", () => {
    expect(suggestMeasureDeadline("substantial", "2026-12-19")).toBe("2027-01-18");
  });

  it("mantém a tabela de dias alinhada à regra", () => {
    expect(MEASURE_DEADLINE_DAYS).toEqual({
      intolerable: 7,
      substantial: 30,
      moderate: 90,
      tolerable: 180,
      trivial: null,
    });
  });
});
