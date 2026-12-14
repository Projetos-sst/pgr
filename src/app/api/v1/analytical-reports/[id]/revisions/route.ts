import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { reviseReport } from "@/shared/server/medicine/analytical-report-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Retificação da versão mais recente pelo coordenador ({ revisionReason, simplified?, dimension?, ... }).
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => reviseReport(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
