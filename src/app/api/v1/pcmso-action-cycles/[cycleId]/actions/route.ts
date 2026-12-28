import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  createScheduleAction,
  listScheduleActions,
} from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listScheduleActions(ctx, (await context.params).cycleId),
  );
}

// Nova ação (5W1H, categoria, fonte do realizado, meses AAAA-MM). Depois da aprovação, entra
// marcada como "incluída depois da aprovação".
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      createScheduleAction(ctx, (await context.params).cycleId, await readJsonBody(req)),
    { status: 201 },
  );
}
