import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { renderCustodyTransferPdf } from "@/shared/server/medicine/custody-transfer-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/**
 * PDF do termo de transferência de prontuários (NOB-110, §13 resíduo 8; NR-7 7.6.1.2): partes,
 * data, contagens e situação, sem lista nominal, notas dos eventos ou dado clínico. Binário, sem
 * Server Action (precedente do `/pdf` do ASO e do relatório). Gotenberg fora → 503.
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { fileName, pdf } = await renderCustodyTransferPdf(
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
