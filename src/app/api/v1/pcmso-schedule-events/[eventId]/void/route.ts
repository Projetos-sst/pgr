import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { voidScheduleEvent } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ eventId: string }> };

// Anula um registro (`reason` obrigatório); o original fica no histórico. Segunda anulação → 409.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      voidScheduleEvent(ctx, (await context.params).eventId, await readJsonBody(req)),
    { status: 201 },
  );
}
