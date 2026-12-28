import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getEmployeeHealthRecordGuard } from "@/shared/server/retention/health-record-guard-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Guarda mínima do prontuário do trabalhador (NOB-110, F2a): só datas e bases normativas
// (NR-7 7.6.1.1, Lei 13.787/2018, Anexo V 4.1 e 5.4), nenhum dado clínico.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getEmployeeHealthRecordGuard(ctx, (await context.params).id),
  );
}
