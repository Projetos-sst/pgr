import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { removeCriticalActivity } from "@/shared/server/medicine/exam-plan-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; activityId: string }> };

// Só a coordenadora, só no rascunho (aprovado não muda).
export function DELETE(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, activityId } = await context.params;
      await removeCriticalActivity(ctx, id, activityId);
    },
    { status: 204 },
  );
}
