import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import * as repo from "@/shared/db/repositories/health-exams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Histórico de anulação e reativação do registro do exame (NOB-110, F2a). */
export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const events = await repo.listHealthExamLifecycleEvents(
      tenantId,
      requiredUuid("Exame inválido.").parse(id),
    );
    if (!events) throw new NotFoundError();
    return events;
  });
}
