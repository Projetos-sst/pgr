import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { renderAsoSigningPdf } from "@/shared/server/medicine/aso-pdf-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; docId: string }> };

/**
 * Versão para assinatura do ASO (NOB-110, P1-01): o mesmo conteúdo arquivado da prévia, sem a faixa
 * "PRÉVIA — sem validade", com aviso de que só vale depois de assinado. Só o examinador do exame
 * com identidade verificada (403 para os demais) e só se o registro do ASO assinado aceitaria esta
 * versão agora (422 com o motivo). Binário, sem Server Action (precedente do `/pdf`).
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { id, docId } = await context.params;
    const { fileName, pdf } = await renderAsoSigningPdf(ctx, id, docId);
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
