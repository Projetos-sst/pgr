import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { revokeProcedureWaiver } from "@/shared/server/medicine/aso-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; waiverId: string }> };

// Revoga uma dispensa ({ justification* }): nova linha; a dispensa original é preservada (NOB-110).
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, waiverId } = await context.params;
      return revokeProcedureWaiver(ctx, id, waiverId, await readJsonBody(req));
    },
    { status: 201 },
  );
}
