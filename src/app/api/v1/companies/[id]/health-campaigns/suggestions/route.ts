import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { suggestHealthCampaigns } from "@/shared/server/medicine/health-campaigns-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// "Sugerir a partir do catálogo": cria campanhas planejadas para os códigos e o ano informados,
// idempotente por (empresa, código, ano). Período variável exige o período confirmado.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      suggestHealthCampaigns(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
