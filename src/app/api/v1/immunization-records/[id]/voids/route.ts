import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { voidImmunizationRecord } from "@/shared/server/medicine/immunization-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Anulação de registro de imunização (NOB-110, F6c2): correção sem UPDATE. { reason } (10 a 500,
// sem CID nem CPF). Anulação não se anula (422); registro já anulado → 409. 201 com a situação.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      voidImmunizationRecord(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
