import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { loadGesAnalysisQueue } from "@/shared/server/pgr/risk-analysis-queue-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) => {
    const { id } = await params;
    return loadGesAnalysisQueue(ctx, id);
  });
}
