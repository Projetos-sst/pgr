import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getCompanyImmunizationPendencies } from "@/shared/server/medicine/immunization-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Pendências de imunização por GES (NOB-110, F6c2): só contagens, sem nome de trabalhador.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    getCompanyImmunizationPendencies(ctx, (await context.params).id),
  );
}
