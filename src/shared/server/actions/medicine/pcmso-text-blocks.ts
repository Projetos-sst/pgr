"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  defineTextBlock,
  listTextBlocks,
  textBlockHistory,
} from "@/shared/server/medicine/pcmso-text-blocks-core";

export async function listPcmsoTextBlocksAction(companyId: string) {
  return officeAction("medicine.pcmso_text_blocks.list", (ctx) =>
    listTextBlocks(ctx, companyId),
  );
}

export async function pcmsoTextBlockHistoryAction(companyId: string, key: string) {
  return officeAction("medicine.pcmso_text_blocks.history", (ctx) =>
    textBlockHistory(ctx, companyId, key),
  );
}

export async function definePcmsoTextBlockAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_text_blocks.define",
    async (ctx) => {
      const row = await defineTextBlock(ctx, companyId, input);
      revalidatePath(`/companies/${companyId}/pcmso-text`);
      revalidatePath(`/companies/${companyId}/pcmso-readiness`);
      return row;
    },
    { audit: true },
  );
}
