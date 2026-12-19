import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  listProcedureReuses,
  recordProcedureReuse,
} from "@/shared/server/medicine/aso-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Histórico de aceites e revogações de aproveitamento de complementar anterior (NR-7 7.5.17).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listProcedureReuses(ctx, (await context.params).id),
  );
}

// Aceite explícito ({ sourceProcedureId*, justification* }): só o médico responsável pelo PCMSO em
// vigor, pela conta vinculada; complementar do mesmo trabalhador, mesma empresa (MED-07), resultado
// disponível, nos 90 dias anteriores ao admissional. Nunca automático.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordProcedureReuse(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
