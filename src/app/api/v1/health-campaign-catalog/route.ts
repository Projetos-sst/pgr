import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { healthCampaignCatalog } from "@/shared/server/medicine/health-campaigns-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Catálogo versionado de campanhas SUGERIDAS (Ministério da Saúde e leis federais; NOB-108).
// Nenhuma entrada é obrigatória; período `variable` precisa ser confirmado por quem planeja.
export function GET(req: NextRequest) {
  return restHandler(req, async () => healthCampaignCatalog());
}
