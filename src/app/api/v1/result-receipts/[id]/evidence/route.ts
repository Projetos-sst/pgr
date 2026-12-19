import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { resultReceiptEvidenceDownload } from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// URL assinada curta do comprovante do recibo: { url, expiresInSeconds, sha256 }.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    resultReceiptEvidenceDownload(ctx, (await context.params).id),
  );
}
