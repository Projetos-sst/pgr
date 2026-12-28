import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getDashboardSummary } from "@/shared/server/platform/dashboard-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  return restHandler(req, (ctx) => getDashboardSummary(ctx));
}
