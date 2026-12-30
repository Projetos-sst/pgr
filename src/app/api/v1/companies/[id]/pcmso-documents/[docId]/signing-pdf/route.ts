import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { renderPcmsoSigningPdf } from "@/shared/server/medicine/pcmso-pdf-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; docId: string }> };

/**
 * Versão para assinatura do PCMSO (NOB-110, P1-01): o mesmo conteúdo arquivado da prévia, sem a
 * faixa "PRÉVIA — sem validade", com aviso de que só vale depois de assinado pelo médico
 * responsável. Só se o registro do PCMSO assinado aceitaria esta prévia agora (422 com o motivo).
 * Binário, sem Server Action (precedente do `/pdf`).
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, docId } = await context.params;
    const { fileName, pdf } = await renderPcmsoSigningPdf(ctx, id, docId);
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
