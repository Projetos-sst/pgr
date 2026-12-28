import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getReportView } from "@/shared/server/medicine/analytical-report-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/**
 * Visualização protegida de uma versão (NOB-110, F4): v2/v3 com a proteção atual e aviso de
 * legado; situação da apresentação (fora do conteúdo e do hash). É o que a tela e o PDF mostram.
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => getReportView(ctx, (await context.params).id));
}
