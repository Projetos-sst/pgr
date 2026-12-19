import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { suggestDefaultActionsForCycle } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

// Ações padrão sugeridas (idempotente): 201 com as criadas; 200 com `created: []` se nada novo.
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const result = await suggestDefaultActionsForCycle(
      ctx,
      (await context.params).cycleId,
    );
    return NextResponse.json(result, { status: result.created.length ? 201 : 200 });
  });
}
