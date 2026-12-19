import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  createCatNotice,
  listEmployeeCatNotices,
} from "@/shared/server/medicine/cat-notice-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Indicação de CAT pelo médico (NOB-110, F6b; NR-7 7.5.19.5 a–c, 7.5.19.6). GET: indicações do
// trabalhador com a situação (equipe com Medicina na empresa). POST: só o examinador do exame
// ligado ou o coordenador em vigor (201); outra conta → 403; CID ou CPF na nota → 422. Sem emissão
// da CAT, sem S-2210, sem transmissão. Sem PUT/DELETE.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listEmployeeCatNotices(ctx, (await context.params).id),
  );
}

export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      createCatNotice(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
