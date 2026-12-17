import type { NextRequest } from "next/server";

import { restHandler, pageParamsFrom } from "@/shared/api/rest";
import { riskInputSchema } from "@/shared/domains/pgr/risk";
import * as repo from "@/shared/db/repositories/risks";
import { riskOptionsQuerySchema } from "@/shared/domains/platform/select-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  // F8 · P11: com `?q=` (mesmo vazio) a listagem responde no modo seletor, com o
  // repositório e o schema da Action `searchRiskOptionsAction` (até 20 opções + `hasMore`).
  if (req.nextUrl.searchParams.has("q"))
    return restHandler(req, ({ tenantId }) =>
      repo.searchRiskOptions(
        tenantId,
        riskOptionsQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams)),
      ),
    );
  return restHandler(req, ({ tenantId }) =>
    repo.listRisks(tenantId, {
      ...pageParamsFrom(req),
      companyId: req.nextUrl.searchParams.get("companyId") ?? undefined,
      workUnitId: req.nextUrl.searchParams.get("workUnitId") ?? undefined,
      gesId: req.nextUrl.searchParams.get("gesId") ?? undefined,
    }),
  );
}

export function POST(req: NextRequest) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const values = riskInputSchema.parse(await req.json());
      return repo.createRisk(tenantId, values);
    },
    { status: 201 },
  );
}
