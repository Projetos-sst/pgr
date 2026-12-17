import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { recordCustodyTransferEvent } from "@/shared/server/medicine/custody-transfer-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Evento do termo (NOB-110, F6b), só inclusão: accepted, accepted_with_reservations e
// not_received pela conta clínica do sucessor; custody_by_organization (sem sucessor) e cancelled
// pelo owner. Nota obrigatória exceto no aceite. 201 com a situação derivada.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordCustodyTransferEvent(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
