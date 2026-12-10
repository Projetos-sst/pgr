"use server";

import { officeAction } from "@/shared/server/office-action";
import { getLiveNominalSchedule } from "@/shared/server/medicine/nominal-schedule-core";

/** Cronograma nominal vivo da empresa (plano aprovado × trabalhadores ativos de hoje). */
export async function getNominalScheduleAction(companyId: string) {
  return officeAction("medicine.pcmso_schedule.get", (ctx) =>
    getLiveNominalSchedule(ctx, companyId),
  );
}
