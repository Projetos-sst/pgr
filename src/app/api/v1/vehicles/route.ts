import type { NextRequest } from "next/server";

import { pageParamsFrom, restHandler } from "@/shared/api/rest";
import * as repo from "@/shared/db/repositories/vehicles";
import { vehicleInputSchema } from "@/shared/domains/inspections/vehicles";
import { vehicleOptionsQuerySchema } from "@/shared/domains/platform/select-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  // F8 · P11: com `?q=` (mesmo vazio) a listagem responde no modo seletor, com o
  // repositório e o schema da Action `searchVehicleOptionsAction` (até 20 opções + `hasMore`).
  if (req.nextUrl.searchParams.has("q"))
    return restHandler(req, ({ tenantId }) =>
      repo.searchVehicleOptions(
        tenantId,
        vehicleOptionsQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams)),
      ),
    );
  return restHandler(req, ({ tenantId }) => {
    const { page, pageSize, search } = pageParamsFrom(req);
    const companyId = req.nextUrl.searchParams.get("companyId") ?? undefined;
    return repo.listVehiclesPaginated(tenantId, { page, pageSize, search, companyId });
  });
}

export function POST(req: NextRequest) {
  return restHandler(
    req,
    async ({ tenantId }) =>
      repo.createVehicle(tenantId, vehicleInputSchema.parse(await req.json())),
    { status: 201 },
  );
}
