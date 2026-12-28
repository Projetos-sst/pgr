import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  listExternalReleases,
  recordExternalRelease,
} from "@/shared/server/medicine/aso-signed-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; signedId: string }> };

// Histórico de liberações clínicas e revogações do ASO externo (NOB-163, P4).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, signedId } = await context.params;
    return listExternalReleases(ctx, id, signedId);
  });
}

// Liberação clínica ({ justification* }): só o coordenador do PCMSO em vigor, pela conta vinculada
// e com identidade verificada. O ASO assinado não é alterado; a conclusão continua do examinador.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, signedId } = await context.params;
      return recordExternalRelease(ctx, id, signedId, await readJsonBody(req));
    },
    { status: 201 },
  );
}
