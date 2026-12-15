import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getCompanyTrail } from "@/shared/server/platform/onboarding-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** F8 · P4: trilha completa de uma empresa; outro tenant ou fora do escopo → 404. */
export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) => getCompanyTrail(ctx, (await params).id));
}
