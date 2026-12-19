import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { confirmChronicPeriodicity } from "@/shared/server/medicine/chronic-conditions-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; conditionId: string }> };

// O médico da conta confirma a periodicidade sugerida ({ followUpPeriodicityMonths* }, igual ao
// valor registrado; senão 422). Só confirmada ela vale (NOB-143).
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, conditionId } = await context.params;
    return confirmChronicPeriodicity(ctx, id, conditionId, await readJsonBody(req));
  });
}
