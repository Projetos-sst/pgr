import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { listAssignmentChanges } from "@/shared/server/medicine/assignment-change-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Histórico de lotação do funcionário (NOB-110, F6a; NR-7 7.5.10): mudanças de GES, função ou
// empresa (só inclusão, escritas pelo gatilho), com a situação do exame de mudança de riscos quando
// a empresa tem Medicina. Sem justificativa do médico e sem dado clínico. Outro tenant → 404.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listAssignmentChanges(ctx, (await context.params).id),
  );
}
