import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { requireMaster } from "@/shared/auth/require-master";
import { revokeVerifierApprovalsBatch } from "@/shared/server/medicine/identity-verification-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ userId: string }> };

// NOB-162: revogação em lote ({ reason }) das verificações vigentes aprovadas por operador com a
// designação já revogada. Cada revogação é decisão registrada do operador que age; o acesso
// clínico correspondente cai na hora.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async () =>
      revokeVerifierApprovalsBatch(
        (await requireMaster()).userId,
        (await context.params).userId,
        await readJsonBody(req),
      ),
    { status: 201, tenantAccess: true },
  );
}
