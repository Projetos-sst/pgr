import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getStandaloneProcedureDependents } from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Registros ligados ao complementar: { resultReceipts, deliveries, physicalCopyRequests, corrections }.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getStandaloneProcedureDependents(ctx, (await context.params).id),
  );
}
