import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getCheckin } from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; checkinId: string }> };

// Check-in com as respostas: só a equipe de saúde. Sem PUT/DELETE (correção = novo check-in
// com `supersedesId`).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, checkinId } = await context.params;
    return getCheckin(ctx, id, checkinId);
  });
}
