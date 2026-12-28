import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { renderAnalyticalReportPdf } from "@/shared/server/medicine/analytical-report-pdf-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/**
 * PDF de uma versão do relatório analítico (NOB-110, F4), da visualização protegida do conteúdo
 * arquivado. Hash divergente → 422; Gotenberg fora → 503. Prévia sem assinatura digital.
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { fileName, pdf } = await renderAnalyticalReportPdf(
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
