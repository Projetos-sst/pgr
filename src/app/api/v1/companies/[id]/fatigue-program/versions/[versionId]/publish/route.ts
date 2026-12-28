import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { publishVersion } from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; versionId: string }> };

// Publica o rascunho (com ao menos uma pergunta): daí em diante a versão é imutável.
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, versionId } = await context.params;
    return publishVersion(ctx, id, versionId);
  });
}
