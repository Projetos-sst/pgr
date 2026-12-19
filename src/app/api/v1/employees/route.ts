import { readJsonBody } from "@/shared/api/read-json-body";
import type { NextRequest } from "next/server";

import { restHandler, pageParamsFrom } from "@/shared/api/rest";
import { employeeInputSchema } from "@/shared/domains/pgr/employees";
import * as repo from "@/shared/db/repositories/employees";
import { companyModuleSchema } from "@/shared/domains/platform/company-modules";
import { employeeOptionsQuerySchema } from "@/shared/domains/platform/select-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  // F8 · P11: com `?q=` (mesmo vazio) a listagem responde no modo seletor, com o
  // repositório e o schema da Action `searchEmployeeOptionsAction` (até 20 opções + `hasMore`).
  if (req.nextUrl.searchParams.has("q"))
    return restHandler(req, ({ tenantId }) =>
      repo.searchEmployeeOptions(
        tenantId,
        employeeOptionsQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams)),
      ),
    );
  return restHandler(req, ({ tenantId }) => {
    const sp = req.nextUrl.searchParams;
    return repo.listEmployees(tenantId, {
      module: companyModuleSchema.optional().parse(sp.get("module") ?? undefined),
      ...pageParamsFrom(req),
      companyId: sp.get("companyId") ?? undefined,
      status: sp.get("status") ?? undefined,
    });
  });
}

export function POST(req: NextRequest) {
  return restHandler(
    req,
    async ({ tenantId }) => {
      const input = employeeInputSchema.parse(await readJsonBody(req));
      return repo.createEmployee(tenantId, input);
    },
    { status: 201 },
  );
}
