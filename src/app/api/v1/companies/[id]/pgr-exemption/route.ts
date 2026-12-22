import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import * as core from "@/shared/server/pgr/pgr-exemption-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) => core.getPgrExemption(ctx, (await params).id));
}

export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async (ctx) =>
      core.declarePgrExemption(ctx, (await params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
