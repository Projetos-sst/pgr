import type { NextRequest } from "next/server";

import { pageParamsFrom, restHandler } from "@/shared/api/rest";
import { listTrailCompanies } from "@/shared/server/platform/onboarding-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** F8 · P4: empresas visíveis com o resumo da trilha de cada serviço (paginado). */
export function GET(req: NextRequest) {
  return restHandler(req, (ctx) => listTrailCompanies(ctx, pageParamsFrom(req)));
}
