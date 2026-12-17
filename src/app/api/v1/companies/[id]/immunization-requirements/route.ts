import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  createImmunizationRequirement,
  listCompanyImmunizationRequirements,
} from "@/shared/server/medicine/immunization-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Requisitos de imunização por GES (NOB-110, F6c2; NR-7 7.3.2 l). GET: equipe com Medicina na
// empresa (com `canManage`). POST: só o coordenador do PCMSO em vigor (201); outra conta → 403.
// Sem lista de vacinas no sistema: vacina, esquema e referência são digitados. Sem DELETE.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listCompanyImmunizationRequirements(ctx, (await context.params).id),
  );
}

export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      createImmunizationRequirement(
        ctx,
        (await context.params).id,
        await readJsonBody(req),
      ),
    { status: 201 },
  );
}
