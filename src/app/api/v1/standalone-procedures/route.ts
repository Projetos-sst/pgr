import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { pageParamsFrom, restHandler } from "@/shared/api/rest";
import {
  createStandaloneProcedure,
  listStandaloneProcedures,
} from "@/shared/server/medicine/standalone-procedures-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Complementar realizado sem exame clínico (NOB-110, F2d; NR-7 7.5.19.3). Não gera ASO nem
 * aptidão e não guarda resultado. Filtros: employeeId, companyId, status (situação derivada),
 * includeAnnulled, page, pageSize. Sem DELETE: a correção é a anulação (`/{id}/annulment`).
 */
export function GET(req: NextRequest) {
  return restHandler(req, async (ctx) => {
    const sp = req.nextUrl.searchParams;
    const { page, pageSize } = pageParamsFrom(req);
    return listStandaloneProcedures(ctx, {
      employeeId: sp.get("employeeId"),
      companyId: sp.get("companyId"),
      status: sp.get("status"),
      includeAnnulled: sp.get("includeAnnulled"),
      page,
      pageSize,
    });
  });
}

// JSON: { employeeId, code, otherDescription?, performedAt, clinicId?, resultStatus?, resultAvailableOn? }
export function POST(req: NextRequest) {
  return restHandler(
    req,
    async (ctx) => createStandaloneProcedure(ctx, await readJsonBody(req)),
    { status: 201 },
  );
}
