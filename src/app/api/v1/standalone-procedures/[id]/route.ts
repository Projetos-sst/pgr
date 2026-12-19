import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  getStandaloneProcedure,
  updateStandaloneProcedure,
} from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Detalhe do complementar sem exame clínico, com a situação derivada e os recibos.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getStandaloneProcedure(ctx, (await context.params).id),
  );
}

// JSON: { resultStatus, resultAvailableOn?, clinicId? } — só a situação do resultado e a clínica
// mudam. Sem DELETE (prontuário, NR-7 7.6.1): a correção é a anulação.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    updateStandaloneProcedure(ctx, (await context.params).id, await readJsonBody(req)),
  );
}
