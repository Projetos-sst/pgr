import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { linkReturnExam } from "@/shared/server/medicine/absence-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Vínculo do exame de retorno ao retorno confirmado ({ healthExamId: uuid | null }, NOB-139):
// mesmo funcionário, tipo retorno ao trabalho, feito até 15 dias antes do retorno (senão 422).
// `null` desfaz. NOB-110 (F6a, D6.3): `late: { reason }` (10 a 1.000) vincula exame feito DEPOIS do
// retorno como "cumprido com atraso" (`linked_late`); sem motivo → 422. Devolve o afastamento com a
// situação derivada (com `dueOn` e a cadeia); nada clínico do exame.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    linkReturnExam(ctx, (await context.params).id, await readJsonBody(req)),
  );
}
