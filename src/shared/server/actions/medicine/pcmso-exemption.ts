"use server";

import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import { listPcmsoExemptionEvents } from "@/shared/db/repositories/pcmso-exemption";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import * as core from "@/shared/server/medicine/pcmso-exemption-core";

const path = (companyId: string) => `/companies/${companyId}/pcmso-readiness`;

export async function getPcmsoExemptionAction(companyId: string) {
  return officeAction("medicine.pcmso_exemption.get", (ctx) =>
    core.getPcmsoExemption(ctx, companyId),
  );
}

export async function listPcmsoExemptionHistoryAction(companyId: string) {
  return officeAction("medicine.pcmso_exemption.history", async (ctx) =>
    (
      await listPcmsoExemptionEvents(
        ctx,
        requiredUuid("Empresa inválida.").parse(companyId),
      )
    ).reverse(),
  );
}

export async function declarePcmsoExemptionAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_exemption.declare",
    async (ctx) => {
      const row = await core.declarePcmsoExemption(ctx, companyId, input);
      revalidatePath(path(companyId));
      return row;
    },
    { audit: true },
  );
}

export async function revokePcmsoExemptionAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_exemption.revoke",
    async (ctx) => {
      const row = await core.revokePcmsoExemption(ctx, companyId, input);
      revalidatePath(path(companyId));
      return row;
    },
    { audit: true },
  );
}
