import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import {
  listResultReceipts,
  recordResultReceipt,
  resultReceiptFields,
} from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Recibos do complementar e a situação derivada (NR-7 7.5.19.3).
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listResultReceipts(ctx, (await context.params).id),
  );
}

// Multipart: kind (delivered | physical_copy_requested), occurredAt (AAAA-MM-DDTHH:mm, horário de
// Brasília), method?, channelDescription?, deliveredByKind?, deliveredByName?, evidenceKind?,
// evidence? (recibo assinado ou comprovante do canal; nunca o laudo). Entrega com resultado
// pendente → 422.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const form = await req.formData();
      const raw = form.get("evidence");
      return recordResultReceipt(
        ctx,
        (await context.params).id,
        resultReceiptFields(form),
        raw instanceof File ? raw : null,
      );
    },
    { status: 201 },
  );
}
