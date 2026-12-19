import type { NextRequest } from "next/server";
import { z } from "zod";

import { restHandler } from "@/shared/api/rest";
import * as repo from "@/shared/db/repositories/risks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const querySchema = z.object({ excludePgrId: z.guid().optional() });

export function GET(req: NextRequest, { params }: Ctx) {
  return restHandler(req, async ({ tenantId }) => {
    const { id } = await params;
    const query = querySchema.parse({
      excludePgrId: req.nextUrl.searchParams.get("excludePgrId") ?? undefined,
    });
    return repo.getRiskDependents(tenantId, id, query.excludePgrId);
  });
}
