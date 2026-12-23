import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getCustodyTransfer } from "@/shared/server/medicine/custody-transfer-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Um termo (NOB-110, F6b): contagens, eventos e a lista nominal (`items`) só para o owner e os
// médicos anterior e sucessor; para os demais `items` é null (D3.4). Outro tenant → 404.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getCustodyTransfer(ctx, (await context.params).id),
  );
}
