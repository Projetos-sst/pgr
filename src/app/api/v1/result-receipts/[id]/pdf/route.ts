import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { renderResultReceiptPdf } from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/**
 * PDF do recibo de entrega do resultado (NOB-110, F2d; NR-7 7.5.19.3), do retrato arquivado
 * (SHA-256 conferido). Binário, pelo mesmo `restHandler`. Sem resultado, aptidão ou CID; a
 * assinatura do trabalhador é manual (linha em branco).
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { fileName, pdf } = await renderResultReceiptPdf(
      ctx,
      (await context.params).id,
    );
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  });
}
