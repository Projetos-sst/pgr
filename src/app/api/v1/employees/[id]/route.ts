import { readJsonBody } from "@/shared/api/read-json-body";
import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { employeeInputSchema } from "@/shared/domains/pgr/employees";
import { parseAssignmentEffectiveOn } from "@/shared/domains/medicine/risk-change";
import * as repo from "@/shared/db/repositories/employees";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const row = await repo.getEmployeeById(tenantId, id);
    if (!row) throw new NotFoundError();
    return row;
  });
}

// NOB-110 (F6a): `assignmentEffectiveOn` (opcional, não futura) = data da troca de GES, função ou
// empresa no histórico de lotação (NR-7 7.5.10); sem ela, hoje.
export function PUT(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const body = await readJsonBody(req);
    const input = employeeInputSchema.parse(body);
    const assignmentEffectiveOn = parseAssignmentEffectiveOn(body);
    const row = await repo.updateEmployee(tenantId, id, input, { assignmentEffectiveOn });
    if (!row) throw new NotFoundError();
    return row;
  });
}

export function DELETE(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const { id } = await params;
      const deleted = await repo.deleteEmployee(tenantId, id);
      if (!deleted) throw new NotFoundError();
    },
    { status: 204 },
  );
}
