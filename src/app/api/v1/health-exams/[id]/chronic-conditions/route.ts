import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import {
  createChronicCondition,
  listChronicConditions,
} from "@/shared/server/medicine/chronic-conditions-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Condições crônicas do trabalhador do exame (NOB-143): só a conta vinculada ao examinador ou ao
// coordenador; demais → 403. Leitura auditada na trilha do prontuário.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listChronicConditions(ctx, (await context.params).id),
  );
}

// Nova condição ({ description*, icd10Code?, diagnosedOn?, status?, notes?,
// followUpPeriodicityMonths? }); a periodicidade entra como sugestão, sem confirmação.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) =>
      createChronicCondition(ctx, (await context.params).id, await readJsonBody(req)),
    { status: 201 },
  );
}
