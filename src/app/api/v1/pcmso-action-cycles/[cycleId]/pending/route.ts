import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { pendingCsv } from "@/shared/domains/medicine/action-schedule";
import { listActionSchedulePending } from "@/shared/server/medicine/pcmso-action-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

/**
 * Pendências do ciclo: atrasos, metas de exame vencidas e retornos/demissionais com prazo de fato.
 * `?asOf=`, `?kind=overdue|unjustified|exam_targets|on_demand`; `?format=csv` baixa o CSV (com
 * proteção contra fórmula). Nomes de trabalhadores só aqui e na tela; nada clínico.
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const sp = req.nextUrl.searchParams;
    const result = await listActionSchedulePending(ctx, (await context.params).cycleId, {
      asOf: sp.get("asOf") ?? undefined,
      kind: sp.get("kind") ?? undefined,
    });
    if (sp.get("format") === "csv")
      return new NextResponse(pendingCsv(result.items), {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="pendencias-cronograma-anual-${result.asOf}.csv"`,
          "cache-control": "no-store",
        },
      });
    return result;
  });
}
