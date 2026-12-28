import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import * as core from "@/shared/server/medicine/pcmso-exemption-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// Revoga a declaração em vigor (owner); a empresa volta a ser obrigada ao PCMSO.
export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async (ctx) =>
      core.revokePcmsoExemption(ctx, (await params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
