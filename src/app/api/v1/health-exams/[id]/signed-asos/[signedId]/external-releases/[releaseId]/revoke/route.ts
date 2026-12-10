import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { revokeExternalRelease } from "@/shared/server/medicine/aso-signed-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; signedId: string; releaseId: string }> };

// Revoga a liberação clínica ({ justification* }): nova linha; o ASO volta a ficar pendente.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, signedId, releaseId } = await context.params;
      return revokeExternalRelease(ctx, id, signedId, releaseId, await readJsonBody(req));
    },
    { status: 201 },
  );
}
