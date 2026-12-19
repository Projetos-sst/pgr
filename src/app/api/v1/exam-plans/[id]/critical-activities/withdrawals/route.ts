import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { withdrawPreviousCriticalActivity } from "@/shared/server/medicine/exam-plan-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Retirada, com motivo, de atividade crítica da versão aprovada anterior que não segue no rascunho
// (NOB-110): { exposureGroup, jobRole?, activityCode, reason }. Só a coordenadora, só no rascunho.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      withdrawPreviousCriticalActivity(
        ctx,
        (await context.params).id,
        await readJsonBody(req),
      ),
    { status: 201 },
  );
}
