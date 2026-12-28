/**
 * Cronograma anual (NOB-110, F5a §4.1): ciclo de 12 meses com qualquer mês inicial, virada de ano,
 * fevereiro bissexto, sugestão do mês inicial e validação da entrada. Dados fictícios.
 */
import {
  actionCycleCreateSchema,
  actionCycleMonths,
  addMonthKey,
  cycleContains,
  cycleEndMonth,
  cyclePeriod,
  monthDiff,
  monthEndDate,
  suggestCycleStartMonth,
} from "@/shared/domains/medicine/action-schedule";

describe("ciclo de 12 meses com qualquer mês inicial", () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))(
    "mês inicial %i gera exatamente 12 meses consecutivos",
    (m) => {
      const start = `2027-${String(m).padStart(2, "0")}`;
      const months = actionCycleMonths(`${start}-01`);
      expect(months).toHaveLength(12);
      expect(months[0].key).toBe(start);
      expect(months[11].key).toBe(cycleEndMonth(start));
      for (let i = 1; i < 12; i += 1)
        expect(monthDiff(months[i - 1].key, months[i].key)).toBe(1);
    },
  );

  it("março/2027 → fevereiro/2028 com rótulos MM/AA", () => {
    const months = actionCycleMonths("2027-03-01");
    expect(months[0]).toEqual({ key: "2027-03", label: "03/27" });
    expect(months[10]).toEqual({ key: "2028-01", label: "01/28" });
    expect(months[11]).toEqual({ key: "2028-02", label: "02/28" });
  });

  it("fevereiro bissexto fecha o período no dia 29", () => {
    expect(monthEndDate("2028-02")).toBe("2028-02-29");
    expect(cyclePeriod("2027-03-01")).toEqual({ start: "2027-03-01", end: "2028-02-29" });
    expect(cyclePeriod("2026-03-01").end).toBe("2027-02-28");
  });

  it("contém só os meses do ciclo", () => {
    const cycle = { startMonth: "2027-03-01" };
    expect(cycleContains(cycle, "2027-02-28")).toBe(false);
    expect(cycleContains(cycle, "2027-03-01")).toBe(true);
    expect(cycleContains(cycle, "2028-02-29")).toBe(true);
    expect(cycleContains(cycle, "2028-03-01")).toBe(false);
  });

  it("soma e diferença de meses atravessam o ano", () => {
    expect(addMonthKey("2027-12", 1)).toBe("2028-01");
    expect(addMonthKey("2027-01", -1)).toBe("2026-12");
    expect(monthDiff("2027-11", "2028-02")).toBe(3);
  });

  it("sugere o mês do ciclo da última prévia vigente; senão o mês atual (só sugestão)", () => {
    const previews = [
      { cycleStart: "2026-05-15", cycleEnd: "2027-05-14" },
      { cycleStart: "2025-05-15", cycleEnd: "2026-05-14" },
    ];
    expect(suggestCycleStartMonth(previews, "2026-12-13")).toBe("2026-05");
    expect(suggestCycleStartMonth(previews, "2027-06-01")).toBe("2027-06");
    expect(suggestCycleStartMonth([], "2027-01-31")).toBe("2027-01");
  });

  it("valida o mês inicial AAAA-MM e recusa campo desconhecido", () => {
    expect(actionCycleCreateSchema.parse({ startMonth: "2027-03" })).toEqual({
      startMonth: "2027-03",
    });
    expect(actionCycleCreateSchema.safeParse({ startMonth: "2027-13" }).success).toBe(
      false,
    );
    expect(actionCycleCreateSchema.safeParse({ startMonth: "03/2027" }).success).toBe(
      false,
    );
    expect(
      actionCycleCreateSchema.safeParse({ startMonth: "2027-03", orgId: "x" }).success,
    ).toBe(false);
  });
});
