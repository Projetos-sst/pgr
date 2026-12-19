import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import * as repo from "@/shared/db/repositories/esocial-events";
import { NotFoundError } from "@/shared/errors/not-found-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  return restHandler(req, ({ tenantId }) => repo.listBatches(tenantId));
}

// POST { eventIds: string[] } — sem transmissão contratada → 409 `ESOCIAL_NOT_CONTRACTED` e nada é
// gravado; na simulação local, agrupa os pending num lote `SIMULADO-…`. S-2220 passa pela regra
// central da saída (NOB-110, auditoria C-08): sem conferência → 422 e nada é enviado.
export function POST(req: NextRequest) {
  return restHandler(
    req,
    async (ctx) => {
      const body = ((await readJsonBody(req)) ?? {}) as { eventIds?: unknown };
      const ids = Array.isArray(body.eventIds) ? body.eventIds.map(String) : [];
      const result = await repo.sendBatch(ctx, ids);
      if (!result) throw new NotFoundError();
      return result;
    },
    { status: 201 },
  );
}
