import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { healthCampaignHistory } from "@/shared/server/medicine/health-campaigns-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; campaignId: string }> };

// Histórico só inclusão (criação, alteração, mudança de situação e exclusão, com retrato).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, campaignId } = await context.params;
    return healthCampaignHistory(ctx, id, campaignId);
  });
}
