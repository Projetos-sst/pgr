import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { correctReturn } from "@/shared/server/medicine/absence-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Correção da data do retorno confirmado ({ returnedOn*, reason* }, NOB-139): só sem exame de
// retorno vinculado (senão 422; desfaça o vínculo antes). O histórico guarda anterior → novo.
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    correctReturn(ctx, (await context.params).id, await readJsonBody(req)),
  );
}
