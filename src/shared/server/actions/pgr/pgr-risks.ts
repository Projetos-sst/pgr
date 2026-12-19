"use server";

import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import { deleteRiskFromPgr } from "@/shared/server/pgr/delete-risk-from-pgr";

export async function deleteRiskFromPgrAction(
  pgrId: string,
  riskId: string,
): Promise<ActionResult<{ id: string; cancelledPlans: number }>> {
  return officeAction(
    "pgr.pgr_risks.delete",
    ({ tenantId }) => deleteRiskFromPgr(tenantId, pgrId, riskId),
    { audit: true },
  );
}
