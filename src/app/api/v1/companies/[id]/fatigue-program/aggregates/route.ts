import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getAggregates } from "@/shared/server/medicine/fatigue-program-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Agregados do programa (escritório) por mês fechado: por pergunta, empresa e GES, um valor por
// trabalhador, com grupo mínimo, homogeneidade e supressão complementar; sem texto livre e sem
// interpretação. `?month=AAAA-MM` (padrão: o mês fechado mais recente; mês aberto → 422).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getAggregates(
      ctx,
      (await context.params).id,
      req.nextUrl.searchParams.get("month") ?? undefined,
    ),
  );
}
