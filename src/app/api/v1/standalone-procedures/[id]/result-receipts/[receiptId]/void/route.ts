import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { voidResultReceipt } from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; receiptId: string }> };

// Correção de um registro anterior: { reason } (mínimo de 10 caracteres). Nada é apagado.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, receiptId } = await context.params;
      return voidResultReceipt(ctx, id, receiptId, await readJsonBody(req));
    },
    { status: 201 },
  );
}
