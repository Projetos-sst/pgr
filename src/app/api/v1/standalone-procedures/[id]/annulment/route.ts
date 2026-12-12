import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { annulStandaloneProcedure } from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/**
 * Anula o complementar sem exame clínico (NOB-110, F2d), no lugar do DELETE: { reason } (10 a
 * 2000 caracteres). Evento auditado em `health_record_lifecycle_events`; os recibos ficam e o
 * complementar anulado não recebe novos registros.
 */
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      annulStandaloneProcedure(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
