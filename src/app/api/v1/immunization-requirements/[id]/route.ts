import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  getImmunizationRequirement,
  updateImmunizationRequirement,
} from "@/shared/server/medicine/immunization-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Requisito de imunização (NOB-110, F6c2). PUT: só o coordenador em vigor altera esquema,
// referência e risco ligado; `status: "retired"` retira (definitivo). GES e vacina não mudam.
// Sem DELETE.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getImmunizationRequirement(ctx, (await context.params).id),
  );
}

export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    updateImmunizationRequirement(
      ctx,
      (await context.params).id,
      await readJsonBody(req),
    ),
  );
}
