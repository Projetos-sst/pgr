import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import {
  HEALTH_EXAM_DELETE_REPLACED_MESSAGE,
  healthExamInputSchema,
} from "@/shared/domains/pgr/health-exams";
import * as repo from "@/shared/db/repositories/health-exams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const row = await repo.getHealthExamById(tenantId, id);
    if (!row) throw new NotFoundError();
    return row;
  });
}

export function PUT(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const input = healthExamInputSchema.parse(await readJsonBody(req));
    const row = await repo.updateHealthExam(tenantId, id, input);
    if (!row) throw new NotFoundError();
    return row;
  });
}

/**
 * Mantido para não quebrar clientes (NOB-110, F2a, D2.8): o exame é prontuário e nunca é excluído.
 * Sempre 409 IN_USE apontando para `POST /health-exams/{id}/annulment`; outro tenant → 404.
 */
export function DELETE(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const row = await repo.getHealthExamById(tenantId, id);
    if (!row) throw new NotFoundError();
    throw new EntityInUseError(HEALTH_EXAM_DELETE_REPLACED_MESSAGE);
  });
}
