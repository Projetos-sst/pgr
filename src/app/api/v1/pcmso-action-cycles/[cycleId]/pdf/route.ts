import { NextResponse, type NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { renderActionSchedulePdf } from "@/shared/server/medicine/pcmso-action-schedule-pdf-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ cycleId: string }> };

/**
 * PDF de acompanhamento do cronograma anual (NOB-110, F5b): programado × realizado, indicadores com
 * denominador e pendências agregadas (sem nomes); `?asOf=AAAA-MM-DD`. Sem Server Action (binário,
 * precedente do `/pdf` do PCMSO e do ASO). Gotenberg fora → 503.
 */
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) => {
    const { fileName, pdf } = await renderActionSchedulePdf(
      ctx,
      (await context.params).cycleId,
      { asOf: req.nextUrl.searchParams.get("asOf") ?? undefined },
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
