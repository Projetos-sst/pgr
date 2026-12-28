import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  deleteHealthCampaign,
  getHealthCampaign,
  updateHealthCampaign,
} from "@/shared/server/medicine/health-campaigns-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; campaignId: string }> };

export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, campaignId } = await context.params;
    return getHealthCampaign(ctx, id, campaignId);
  });
}

export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, campaignId } = await context.params;
    return updateHealthCampaign(ctx, id, campaignId, await readJsonBody(req));
  });
}

// Só campanha planejada é excluída; as demais são canceladas (PUT com status `cancelled`).
export function DELETE(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, campaignId } = await context.params;
      await deleteHealthCampaign(ctx, id, campaignId);
      return null;
    },
    { status: 204 },
  );
}
