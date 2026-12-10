import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import {
  filterNominalSchedule,
  nominalScheduleCsv,
  sortNominalSchedule,
} from "@/shared/domains/medicine/nominal-schedule";
import { getLiveNominalSchedule } from "@/shared/server/medicine/nominal-schedule-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cronograma nominal vivo do PCMSO (só equipe do escritório). JSON por padrão; `?format=csv`
 * baixa o CSV (7 colunas + situação). Filtros opcionais: `month` (AAAA-MM), `ges` (nome) e `type`
 * (tipo de exame); ordenação `sort` (`month` padrão, `worker`, `ges`, `type`). Só nomes e exames previstos: sem resultado, aptidão ou diagnóstico.
 */
export function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return restHandler(req, async (ctx) => {
    const { id } = await params;
    const { plan, schedule } = await getLiveNominalSchedule(ctx, id);
    const search = req.nextUrl.searchParams;
    const rows = sortNominalSchedule(
      filterNominalSchedule(schedule.rows, {
        month: search.get("month") ?? undefined,
        ges: search.get("ges") ?? undefined,
        type: search.get("type") ?? undefined,
      }),
      search.get("sort"),
    );
    if (search.get("format") === "csv")
      return new NextResponse(nominalScheduleCsv(rows), {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="cronograma-pcmso-${schedule.today}.csv"`,
          "cache-control": "no-store",
        },
      });
    return { plan, ...schedule, rows };
  });
}
