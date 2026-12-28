import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { NotFoundError } from "@/shared/errors/not-found-error";
import * as repo from "@/shared/db/repositories/risk-assessments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId, userId }) => {
    const { id } = await params;
    const row = await repo.confirmRiskAssessment(tenantId, id, userId);
    if (!row) throw new NotFoundError();
    return row;
  });
}
