import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { recordRiskChangeAssessment } from "@/shared/server/medicine/assignment-change-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Avaliação da mudança de riscos pelo coordenador do PCMSO em vigor (NOB-110, F6a, D5.5):
// { kind: "medical_waiver" | "medical_required", justification (20 a 2.000) }. 201 com a situação
// derivada. Outra conta (inclusive owner e colaborador) → 403; outro tenant → 404. Só inclusão.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      recordRiskChangeAssessment(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
