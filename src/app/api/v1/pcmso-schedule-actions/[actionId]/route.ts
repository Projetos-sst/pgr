import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  deleteScheduleAction,
  getScheduleAction,
  updateScheduleAction,
} from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ actionId: string }> };

export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getScheduleAction(ctx, (await context.params).actionId),
  );
}

// Textos sempre; meses só em rascunho (depois, reprogramação). Após a aprovação grava retrato.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    updateScheduleAction(ctx, (await context.params).actionId, await readJsonBody(req)),
  );
}

// Só ação de ciclo em rascunho é excluída; fora dele → 422 (cancele a ação).
export function DELETE(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      await deleteScheduleAction(ctx, (await context.params).actionId);
      return null;
    },
    { status: 204 },
  );
}
