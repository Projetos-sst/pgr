import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  removeProcedure,
  setProcedureResultStatus,
} from "@/shared/server/medicine/aso-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; procedureId: string }> };

// Atualiza só a situação do resultado ({ resultStatus: "available" | "pending" }) (NOB-110).
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, procedureId } = await context.params;
    return setProcedureResultStatus(ctx, id, procedureId, await readJsonBody(req));
  });
}

export function DELETE(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, procedureId } = await context.params;
      await removeProcedure(ctx, id, procedureId);
    },
    { status: 204 },
  );
}
