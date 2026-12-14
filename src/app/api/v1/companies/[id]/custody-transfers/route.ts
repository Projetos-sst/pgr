import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  listCompanyCustodyTransfers,
  openManualCustodyTransfer,
} from "@/shared/server/medicine/custody-transfer-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Termos de transferência de prontuários da empresa (NOB-110, F6b; NR-7 7.6.1.2). GET: termos com
// contagens e situação (sem a lista nominal). POST: termo manual de designação encerrada antes da
// F6b `{ fromAssignmentId*, physicalArchiveNote?, custodianNote? }` (201, só owner; já tem termo
// → 409). A troca e o encerramento do coordenador abrem o termo sozinhos. Sem PUT/DELETE.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listCompanyCustodyTransfers(ctx, (await context.params).id),
  );
}

export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      openManualCustodyTransfer(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
