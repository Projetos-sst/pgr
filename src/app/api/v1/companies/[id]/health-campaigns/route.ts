import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { pageParamsFrom, restHandler } from "@/shared/api/rest";
import {
  createHealthCampaign,
  listHealthCampaigns,
} from "@/shared/server/medicine/health-campaigns-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Campanhas de saúde da empresa (NOB-108): lista com filtros `year` e `status` (+ paginação).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const sp = req.nextUrl.searchParams;
    const { page, pageSize } = pageParamsFrom(req);
    return listHealthCampaigns(ctx, (await context.params).id, {
      page,
      pageSize,
      year: sp.get("year") ?? undefined,
      status: sp.get("status") ?? undefined,
    });
  });
}

// Nova campanha (tema, período, público-alvo e responsável obrigatórios).
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      createHealthCampaign(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
