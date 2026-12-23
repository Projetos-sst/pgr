import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import * as core from "@/shared/server/pgr/pgr-exemption-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) =>
    core.listPgrExemptionHistory(ctx, (await params).id),
  );
}
