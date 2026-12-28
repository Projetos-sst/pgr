"use server";

import { revalidatePath } from "next/cache";

import { copyGes, getGesCopyPreview } from "@/shared/db/repositories/ges-copy";
import {
  gesCopyInputSchema,
  gesCopyPreviewQuerySchema,
  type GesCopyInput,
  type GesCopyPreview,
  type GesCopyResult,
} from "@/shared/domains/pgr/ges-copy";
import { officeAction } from "@/shared/server/office-action";
import { assertPgrEditable } from "@/shared/server/pgr/pgr-lock";
import type { ActionResult } from "@/shared/server/result";

export async function previewGesCopyAction(
  sourceId: string,
  destinationCompanyId?: string,
): Promise<ActionResult<GesCopyPreview>> {
  return officeAction("pgr.ges.copy_preview", async ({ tenantId }) => {
    const query = gesCopyPreviewQuerySchema.parse({ companyId: destinationCompanyId });
    return getGesCopyPreview(tenantId, sourceId, query.companyId);
  });
}

export async function copyGesAction(
  sourceId: string,
  input: GesCopyInput,
): Promise<ActionResult<GesCopyResult>> {
  return officeAction(
    "pgr.ges.copy",
    async ({ tenantId }) => {
      const values = gesCopyInputSchema.parse(input);
      if (values.pgrId) await assertPgrEditable(tenantId, values.pgrId);
      const result = await copyGes(tenantId, sourceId, values);
      revalidatePath("/ges");
      revalidatePath("/risks");
      if (values.pgrId) revalidatePath(`/pgr/${values.pgrId}`);
      return result;
    },
    { audit: true },
  );
}
