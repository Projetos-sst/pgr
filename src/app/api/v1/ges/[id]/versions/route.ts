import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { createGesVersion } from "@/shared/db/repositories/ges-copy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function POST(req: NextRequest, { params }: Ctx) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const { id } = await params;
      return createGesVersion(tenantId, id);
    },
    { status: 201 },
  );
}
