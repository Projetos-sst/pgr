import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getCatNotice } from "@/shared/server/medicine/cat-notice-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Uma indicação de CAT (NOB-110, F6b) com o desfecho. Outro tenant → 404.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => getCatNotice(ctx, (await context.params).id));
}
