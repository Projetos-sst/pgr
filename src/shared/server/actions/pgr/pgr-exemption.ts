"use server";

import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import * as core from "@/shared/server/pgr/pgr-exemption-core";

const path = (companyId: string) => `/companies/${companyId}`;

export async function getPgrExemptionAction(companyId: string) {
  return officeAction("pgr.exemption.get", (ctx) => core.getPgrExemption(ctx, companyId));
}

export async function getPgrExemptionScreenAction(companyId: string) {
  return officeAction("pgr.exemption.screen", (ctx) =>
    core.getPgrExemptionScreen(ctx, companyId),
  );
}

export async function listPgrExemptionHistoryAction(companyId: string) {
  return officeAction("pgr.exemption.history", (ctx) =>
    core.listPgrExemptionHistory(ctx, companyId),
  );
}

export async function declarePgrExemptionAction(companyId: string, input: unknown) {
  return officeAction(
    "pgr.exemption.declare",
    async (ctx) => {
      const row = await core.declarePgrExemption(ctx, companyId, input);
      revalidatePath(path(companyId));
      return row;
    },
    { audit: true },
  );
}

export async function revokePgrExemptionAction(companyId: string, input: unknown) {
  return officeAction(
    "pgr.exemption.revoke",
    async (ctx) => {
      const row = await core.revokePgrExemption(ctx, companyId, input);
      revalidatePath(path(companyId));
      return row;
    },
    { audit: true },
  );
}
