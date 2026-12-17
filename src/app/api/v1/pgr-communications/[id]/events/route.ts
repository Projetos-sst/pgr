import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { recordPgrCommunicationEvent } from "@/shared/server/medicine/pgr-communication-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Evento da comunicação (NOB-110, F6b), só inclusão: acknowledged/responded/closed (equipe do PGR,
// PGR no sistema), delivered_externally/closed (equipe da Medicina, PGR externo; sem envio real),
// cancelled (só o autor, antes de ciência, resposta ou envio). 201 com a situação derivada.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordPgrCommunicationEvent(
        ctx,
        (await context.params).id,
        await readJsonBody(req),
      ),
    { status: 201 },
  );
}
