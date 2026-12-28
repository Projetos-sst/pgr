import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { actionCycleHistory } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

// Histórico do ciclo (só inclusão): aprovação, reprogramações, realizações, anulações.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    actionCycleHistory(ctx, (await context.params).cycleId),
  );
}
