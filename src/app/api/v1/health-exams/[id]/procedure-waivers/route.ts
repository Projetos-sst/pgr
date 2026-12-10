import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  listProcedureWaivers,
  recordProcedureWaiver,
} from "@/shared/server/medicine/aso-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Histórico de dispensas e revogações dos complementares previstos do exame (NOB-110).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listProcedureWaivers(ctx, (await context.params).id),
  );
}

// Dispensa fundamentada ({ code*, otherDescription?, reasonCategory*, justification* }): só o
// médico examinador do exame ou o coordenador do PCMSO em vigor, pela conta vinculada.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordProcedureWaiver(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
