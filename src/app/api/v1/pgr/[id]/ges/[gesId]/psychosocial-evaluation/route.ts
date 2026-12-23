import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import * as core from "@/shared/server/pgr/psychosocial-evaluation-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; gesId: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) => {
    const { id, gesId } = await params;
    return core.getPgrPsychosocialEvaluation(ctx, id, gesId);
  });
}

export function PUT(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async (ctx) => {
    const { id, gesId } = await params;
    return core.savePgrPsychosocialEvaluation(ctx, id, gesId, await readJsonBody(req));
  });
}

export function DELETE(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, gesId } = await params;
      await core.removePgrPsychosocialEvaluation(ctx, id, gesId);
    },
    { status: 204 },
  );
}
