import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { copyPreviousCriticalActivities } from "@/shared/server/medicine/exam-plan-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// "Copiar atividades críticas da versão anterior" (NOB-110): só a coordenadora, só no rascunho.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => copyPreviousCriticalActivities(ctx, (await context.params).id),
    { status: 201 },
  );
}
