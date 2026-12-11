import { NextResponse, type NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { suggestHealthCampaigns } from "@/shared/server/medicine/health-campaigns-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// "Sugerir a partir do catálogo": cria campanhas planejadas para os códigos e o ano informados,
// idempotente por (empresa, código, ano). `201` quando criou alguma; `200` com `created: []` quando
// todas já existiam (nada novo). Data variável fora do ano de referência exige o período.
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const result = await suggestHealthCampaigns(
      ctx,
      (await context.params).id,
      await readJsonBody(req),
    );
    return NextResponse.json(result, { status: result.created.length ? 201 : 200 });
  });
}
