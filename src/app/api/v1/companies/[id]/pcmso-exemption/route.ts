import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import * as core from "@/shared/server/medicine/pcmso-exemption-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// Situação da dispensa do PCMSO (NR-01 1.8.6) hoje: condições vivas, declaração e histórico.
export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) => core.getPcmsoExemption(ctx, (await params).id));
}

// Declara a dispensa (owner). Condição não confirmada → 422 com a lista.
export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async (ctx) =>
      core.declarePcmsoExemption(ctx, (await params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
