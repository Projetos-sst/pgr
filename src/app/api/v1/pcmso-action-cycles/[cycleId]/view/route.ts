import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getActionScheduleView } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

// Mês a mês (programado × realizado) e indicadores com denominador; `?asOf=AAAA-MM-DD`.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getActionScheduleView(ctx, (await context.params).cycleId, {
      asOf: req.nextUrl.searchParams.get("asOf") ?? undefined,
    }),
  );
}
