import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  listScheduleActionEvents,
  recordScheduleEvent,
} from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ actionId: string }> };

export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listScheduleActionEvents(ctx, (await context.params).actionId),
  );
}

// Registro: `kind` rescheduled | performed (só fonte manual) | justified | cancelled | note.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordScheduleEvent(ctx, (await context.params).actionId, await readJsonBody(req)),
    { status: 201 },
  );
}
