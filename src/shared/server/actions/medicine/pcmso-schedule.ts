"use server";

import { cyclePeriodForCompany } from "@/shared/server/medicine/pcmso-action-schedule-core";
import { officeAction } from "@/shared/server/office-action";
import { getLiveNominalSchedule } from "@/shared/server/medicine/nominal-schedule-core";

/** Cronograma nominal vivo da empresa (plano aprovado × trabalhadores ativos de hoje). */
export async function getNominalScheduleAction(companyId: string, cycleId?: string) {
  return officeAction("medicine.pcmso_schedule.get", async (ctx) =>
    getLiveNominalSchedule(ctx, companyId, {
      // NOB-110 (F5a): meses de um ciclo do cronograma anual cadastrado.
      cycle: cycleId ? await cyclePeriodForCompany(ctx, companyId, cycleId) : undefined,
    }),
  );
}
