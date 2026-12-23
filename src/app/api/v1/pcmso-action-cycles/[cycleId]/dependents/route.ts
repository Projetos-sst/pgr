import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { actionCycleDependents } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

// Contagem de ações, metas de exame e registros do ciclo.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    actionCycleDependents(ctx, (await context.params).cycleId),
  );
}
