import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getPgrCommunication } from "@/shared/server/medicine/pgr-communication-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Uma comunicação da Medicina ao PGR (NOB-110, F6b) com os eventos. Outro tenant → 404.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getPgrCommunication(ctx, (await context.params).id),
  );
}
