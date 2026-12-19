import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { baselineActionCycle } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

// Aprova a programação (`{ "confirm": true }`): congela as metas nominais; já aprovado → 422.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      baselineActionCycle(ctx, (await context.params).cycleId, await readJsonBody(req)),
    { status: 201 },
  );
}
