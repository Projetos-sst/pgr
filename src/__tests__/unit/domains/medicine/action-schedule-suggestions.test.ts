/**
 * Ações padrão sugeridas (NOB-110, F5a §5.5): nenhuma data inventada; sob demanda sem mês;
 * relatório e PCMSO só quando o mês cai no ciclo; campanhas pelos meses do período; idempotência
 * por categoria e fonte. Dados fictícios.
 */
import { scheduleActionCreateSchema } from "@/shared/domains/medicine/action-schedule";
import {
  actionKey,
  suggestDefaultActions,
} from "@/shared/domains/medicine/action-schedule-suggestions";

const base = {
  startMonth: "2027-03-01",
  existing: [],
  lastSignedPcmsoOn: null,
  lastFinalizedReportPeriodEnd: null,
  campaigns: [],
  nominalAdmissional: { clinical: false, complementary: false },
};

describe("ações padrão sugeridas", () => {
  it("sem fonte de mês: tudo 'a definir' ou sob demanda, nunca data inventada", () => {
    const list = suggestDefaultActions(base);
    const withMonths = list.filter((a) => a.plannedMonths.length);
    expect(withMonths).toEqual([]);
    expect(list.find((a) => a.category === "pcmso_elaboration")).toBeDefined();
    expect(
      list.filter((a) => a.sourceKind === "on_demand_exams").map((a) => a.examType),
    ).toEqual(["admissional", "return_to_work", "change_of_function", "dismissal"]);
    expect(list.find((a) => a.category === "immunization")?.sourceKind).toBe("manual");
    for (const a of list)
      expect(scheduleActionCreateSchema.safeParse(a).success).toBe(true);
  });

  it("PCMSO e relatório só quando o mês calculado cai no ciclo", () => {
    const inside = suggestDefaultActions({
      ...base,
      lastSignedPcmsoOn: "2026-06-10",
      lastFinalizedReportPeriodEnd: "2026-08-31",
    });
    expect(inside.find((a) => a.category === "pcmso_review")?.plannedMonths).toEqual([
      "2027-06",
    ]);
    expect(inside.find((a) => a.category === "analytical_report")?.plannedMonths).toEqual(
      ["2027-08"],
    );
    expect(
      inside.find((a) => a.category === "report_presentation")?.plannedMonths,
    ).toEqual(["2027-09"]);
    const outside = suggestDefaultActions({
      ...base,
      lastSignedPcmsoOn: "2025-01-10",
      lastFinalizedReportPeriodEnd: "2027-03-31",
    });
    expect(outside.find((a) => a.category === "pcmso_review")?.plannedMonths).toEqual([]);
    expect(
      outside.find((a) => a.category === "analytical_report")?.plannedMonths,
    ).toEqual([]);
  });

  it("campanha não cancelada vira ação com os meses do período dentro do ciclo", () => {
    const list = suggestDefaultActions({
      ...base,
      campaigns: [
        {
          id: "c1",
          theme: "Vacinação contra influenza (EXEMPLO)",
          catalogCode: "MS-INFLUENZA-2026",
          periodStart: "2027-02-15",
          periodEnd: "2027-04-10",
          status: "planned",
          responsibleName: "EXEMPLO",
          targetAudience: "Todos",
        },
        {
          id: "c2",
          theme: "Cancelada",
          catalogCode: null,
          periodStart: "2027-05-01",
          periodEnd: "2027-05-31",
          status: "cancelled",
          responsibleName: "EXEMPLO",
          targetAudience: "Todos",
        },
      ],
    });
    const vaccine = list.find((a) => a.healthCampaignId === "c1")!;
    expect(vaccine).toMatchObject({
      category: "immunization",
      plannedMonths: ["2027-03", "2027-04"],
    });
    expect(list.find((a) => a.healthCampaignId === "c2")).toBeUndefined();
    expect(list.filter((a) => a.category === "immunization")).toHaveLength(1);
  });

  it("idempotente: o que já existe não é sugerido de novo", () => {
    const first = suggestDefaultActions(base);
    const again = suggestDefaultActions({ ...base, existing: first });
    expect(again).toEqual([]);
    expect(new Set(first.map(actionKey)).size).toBe(first.length);
  });
});
