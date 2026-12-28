import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  getChronicCondition,
  updateChronicCondition,
} from "@/shared/server/medicine/chronic-conditions-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; conditionId: string }> };

// Condição com o histórico (NOB-143). Sem DELETE: guarda do prontuário; a condição superada fica
// como "resolved".
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, conditionId } = await context.params;
    return getChronicCondition(ctx, id, conditionId);
  });
}

// Substitui os campos clínicos. Mudar a periodicidade sugerida desfaz a confirmação.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, conditionId } = await context.params;
    return updateChronicCondition(ctx, id, conditionId, await readJsonBody(req));
  });
}
