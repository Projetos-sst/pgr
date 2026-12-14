import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { previewAssignmentRiskChange } from "@/shared/server/medicine/assignment-change-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Simulação da troca de GES/função na mesma empresa ({ gesId, jobRoleId }, NOB-110, F6a, D5.3): diz
// se os riscos validados mudam e se o exame de mudança de riscos será exigido. 200; nada é gravado.
export function POST(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    previewAssignmentRiskChange(ctx, (await context.params).id, await readJsonBody(req)),
  );
}
