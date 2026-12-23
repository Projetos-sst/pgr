import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { healthExamAnnulmentSchema } from "@/shared/domains/pgr/health-exams";
import * as repo from "@/shared/db/repositories/health-exams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Reativa o registro anulado do exame (NOB-110, F2a; D2.5: só o administrador → senão 403). */
export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async (ctx) => {
      const { id } = await params;
      const examId = requiredUuid("Exame inválido.").parse(id);
      const { reason } = healthExamAnnulmentSchema.parse(await readJsonBody(req));
      return repo.reinstateHealthExam(ctx, examId, reason);
    },
    { status: 201 },
  );
}
