import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getExaminerClinicalRecord } from "@/shared/server/medicine/clinical-record-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// NOB-110 (F2b): o examinador já registrou o atendimento no prontuário? Só a existência e a data
// da primeira nota dele (sem conteúdo). Equipe do escritório lê; cliente 403; outro tenant 404.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getExaminerClinicalRecord(ctx, (await context.params).id),
  );
}
