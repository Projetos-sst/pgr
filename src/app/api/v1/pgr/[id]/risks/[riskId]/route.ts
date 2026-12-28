import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { deleteRiskFromPgr } from "@/shared/server/pgr/delete-risk-from-pgr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; riskId: string }> };

export function DELETE(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const { id: pgrId, riskId } = await params;
      await deleteRiskFromPgr(tenantId, pgrId, riskId);
    },
    { status: 204 },
  );
}
