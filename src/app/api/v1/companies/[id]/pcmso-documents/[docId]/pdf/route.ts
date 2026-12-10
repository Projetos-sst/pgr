import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { renderPcmsoPreviewPdf } from "@/shared/server/medicine/pcmso-pdf-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; docId: string }> };

/**
 * PDF da prévia arquivada do PCMSO (NOB-109), renderizado do conteúdo arquivado (imutável).
 * Binário (application/pdf), pelo mesmo `restHandler` (auth da equipe do escritório e mapa de
 * erros). É prévia, não PCMSO assinado: o documento leva a faixa "PRÉVIA".
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, docId } = await context.params;
    const { fileName, pdf } = await renderPcmsoPreviewPdf(ctx, id, docId);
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
