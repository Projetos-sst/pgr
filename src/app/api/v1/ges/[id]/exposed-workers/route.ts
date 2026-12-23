import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { gesExposedWorkersInputSchema } from "@/shared/domains/pgr/exposed-workers";
import * as repo from "@/shared/db/repositories/ges";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    return repo.getGesExposedWorkers(tenantId, id);
  });
}

export function PUT(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId, userId }) => {
    const { id } = await params;
    const input = gesExposedWorkersInputSchema.parse(await req.json());
    return repo.setGesExposedWorkers(tenantId, id, input, userId);
  });
}

export function DELETE(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const { id } = await params;
      await repo.clearGesExposedWorkers(tenantId, id);
    },
    { status: 204 },
  );
}
