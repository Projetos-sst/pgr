import { readJsonBody } from "@/shared/api/read-json-body";
import type { NextRequest } from "next/server";

import { restHandler, pageParamsFrom } from "@/shared/api/rest";
import { companyStatusSchema } from "@/shared/domains/pgr/companies";
import * as repo from "@/shared/db/repositories/companies";
import { companyModuleSchema } from "@/shared/domains/platform/company-modules";
import { companyOptionsQuerySchema } from "@/shared/domains/platform/select-options";
import { registerCompany } from "@/shared/server/platform/company-registration-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  // F8 · P11: com `?q=` (mesmo vazio) a listagem responde no modo seletor, com o
  // repositório e o schema da Action `searchCompanyOptionsAction` (até 20 opções + `hasMore`).
  if (req.nextUrl.searchParams.has("q"))
    return restHandler(req, ({ tenantId }) =>
      repo.searchCompanyOptions(
        tenantId,
        companyOptionsQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams)),
      ),
    );
  const status = companyStatusSchema.safeParse(req.nextUrl.searchParams.get("status"));
  return restHandler(req, ({ tenantId }) =>
    repo.listCompanies(tenantId, {
      module: companyModuleSchema
        .optional()
        .parse(req.nextUrl.searchParams.get("module") ?? undefined),
      ...pageParamsFrom(req),
      search: req.nextUrl.searchParams.get("search") ?? undefined,
      state: req.nextUrl.searchParams.get("state") ?? undefined,
      status: status.success ? status.data : undefined,
    }),
  );
}

export function POST(req: NextRequest) {
  return restHandler(req, async (ctx) => registerCompany(ctx, await readJsonBody(req)), {
    status: 201,
  });
}
