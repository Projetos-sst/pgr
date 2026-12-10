import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { linkReturnExam } from "@/shared/server/medicine/absence-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Vínculo do exame de retorno ao retorno confirmado ({ healthExamId: uuid | null }, NOB-139):
// mesmo funcionário, tipo retorno ao trabalho, feito até 15 dias antes do retorno (senão 422).
// `null` desfaz. Devolve o afastamento com a situação derivada; nada clínico do exame.
export function PUT(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    linkReturnExam(ctx, (await context.params).id, await readJsonBody(req)),
  );
}
