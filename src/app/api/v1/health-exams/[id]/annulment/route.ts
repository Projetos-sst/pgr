import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { healthExamAnnulmentSchema } from "@/shared/domains/pgr/health-exams";
import * as repo from "@/shared/db/repositories/health-exams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Anula o registro do exame (NOB-110, F2a), no lugar do DELETE: o exame fica no prontuário (NR-7
 * 7.6.1) e sai dos fluxos ativos. Exame com ASO assinado, entrega, liberação, S-2220 fora de
 * rascunho, retorno de afastamento ou aproveitamento vigente → 409 IN_USE.
 */
export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async (ctx) => {
      const { id } = await params;
      const examId = requiredUuid("Exame inválido.").parse(id);
      const { reason } = healthExamAnnulmentSchema.parse(await readJsonBody(req));
      return repo.annulHealthExam(ctx, examId, reason);
    },
    { status: 201 },
  );
}
