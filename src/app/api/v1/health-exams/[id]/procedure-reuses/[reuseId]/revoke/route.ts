import type { NextRequest } from "next/server";

import { readJsonBody } from "@/shared/api/read-json-body";
import { restHandler } from "@/shared/api/rest";
import { revokeProcedureReuse } from "@/shared/server/medicine/aso-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string; reuseId: string }> };

// Revoga um aceite de aproveitamento ({ justification* }): nova linha; o aceite original é
// preservado. Só o médico responsável pelo PCMSO em vigor.
export function POST(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async (ctx) => {
      const { id, reuseId } = await context.params;
      return revokeProcedureReuse(ctx, id, reuseId, await readJsonBody(req));
    },
    { status: 201 },
  );
}
