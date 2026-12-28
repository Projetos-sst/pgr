import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { recordHealthCampaignExecution } from "@/shared/server/medicine/health-campaigns-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; campaignId: string }> };

// Registro da realização (P5): data, o que foi feito e nº de participantes; conclui a campanha.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, campaignId } = await context.params;
    return recordHealthCampaignExecution(ctx, id, campaignId, await readJsonBody(req));
  });
}
