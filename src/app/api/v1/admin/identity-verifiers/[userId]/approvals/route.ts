import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { requireMaster } from "@/shared/auth/require-master";
import { verifierApprovals } from "@/shared/server/medicine/identity-verification-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ userId: string }> };

// NOB-162: revisão das verificações aprovadas por um operador (incidente). Master pela sessão real
// E designado no banco (o bypass dev não substitui). Só metadados; nenhum dado clínico.
export function GET(req: NextRequest, context: Context) {
  return restHandler(
    req,
    async () =>
      verifierApprovals((await requireMaster()).userId, (await context.params).userId),
    { tenantAccess: true },
  );
}
