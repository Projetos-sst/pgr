import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  createPgrCommunication,
  listPgrCommunications,
} from "@/shared/server/medicine/pgr-communication-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Comunicação da Medicina ao PGR da empresa (NOB-110, F6b; NR-7 7.5.5, 7.5.19.4, 7.5.19.5 d).
// GET: lista com a situação derivada e os eventos que a conta pode registrar (Medicina OU PGR da
// empresa). POST: só o coordenador do PCMSO em vigor (201); outra conta → 403; CPF no texto → 422.
// Sobre grupo (GES, função ou unidade), nunca trabalhador. Sem PUT/DELETE (só inclusão).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listPgrCommunications(ctx, (await context.params).id),
  );
}

export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      createPgrCommunication(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
