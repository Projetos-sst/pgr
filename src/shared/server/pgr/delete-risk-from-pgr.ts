import "server-only";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import * as repo from "@/shared/db/repositories/risks";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { assertPgrEditable } from "./pgr-lock";

const idSchema = z.guid();

export const RISK_NOT_IN_PGR_MESSAGE =
  "Este risco não está mais neste PGR. Atualize a página para ver o inventário atual.";

export async function deleteRiskFromPgr(
  tenantId: string,
  pgrId: string,
  riskId: string,
): Promise<{ id: string; cancelledPlans: number }> {
  const ids = z
    .object({ pgrId: idSchema, riskId: idSchema })
    .safeParse({ pgrId, riskId });
  if (!ids.success) throw new NotFoundError();
  await assertPgrEditable(tenantId, pgrId);
  if (!(await repo.isRiskLinkedToPgr(tenantId, pgrId, riskId))) {
    throw new NotFoundError(RISK_NOT_IN_PGR_MESSAGE);
  }
  const deleted = await repo.deleteRisk(tenantId, riskId);
  if (!deleted) throw new NotFoundError();
  revalidatePath(`/pgr/${pgrId}`);
  revalidatePath("/risks");
  return { id: riskId, cancelledPlans: deleted.cancelledPlans };
}
