import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getAggregates } from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Agregados do programa (escritório): por pergunta, empresa e GES, com grupo mínimo e supressão
// complementar; sem texto livre e sem interpretação. `?versionId=` (padrão: versão vigente).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getAggregates(
      ctx,
      (await context.params).id,
      req.nextUrl.searchParams.get("versionId") ?? undefined,
    ),
  );
}
