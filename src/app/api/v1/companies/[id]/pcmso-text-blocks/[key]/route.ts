import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { textBlockHistory } from "@/shared/server/medicine/pcmso-text-blocks-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; key: string }> };

// Histórico (todas as versões) de um bloco editável do texto-base do PCMSO.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, key } = await context.params;
    return textBlockHistory(ctx, id, key);
  });
}
