import type { NextRequest } from "next/server";

import { restHandler, pageParamsFrom } from "@/shared/api/rest";
import {
  workUnitInputSchema,
  workUnitStatusSchema,
} from "@/shared/domains/pgr/work-units";
import * as repo from "@/shared/db/repositories/work-units";
import { workUnitOptionsQuerySchema } from "@/shared/domains/platform/select-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  // F8 · P11: com `?q=` (mesmo vazio) a listagem responde no modo seletor, com o
  // repositório e o schema da Action `searchWorkUnitOptionsAction` (até 20 opções + `hasMore`).
  if (req.nextUrl.searchParams.has("q"))
    return restHandler(req, ({ tenantId }) =>
      repo.searchWorkUnitOptions(
        tenantId,
        workUnitOptionsQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams)),
      ),
    );
  const status = workUnitStatusSchema.safeParse(req.nextUrl.searchParams.get("status"));
  return restHandler(req, ({ tenantId }) =>
    repo.listWorkUnits(tenantId, {
      ...pageParamsFrom(req),
      companyId: req.nextUrl.searchParams.get("companyId") ?? undefined,
      status: status.success ? status.data : undefined,
      search: req.nextUrl.searchParams.get("search") ?? undefined,
    }),
  );
}

export function POST(req: NextRequest) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const input = workUnitInputSchema.parse(await req.json());
      return repo.createWorkUnit(tenantId, input);
    },
    { status: 201 },
  );
}
