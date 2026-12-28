import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { closeActionCycle } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

// Encerra o ciclo aprovado (`note` opcional; corpo vazio aceito).
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const hasBody = req.headers.get("content-length") !== "0" && req.body !== null;
      const body = hasBody ? await readJsonBody(req) : {};
      return closeActionCycle(ctx, (await context.params).cycleId, body);
    },
    { status: 201 },
  );
}
