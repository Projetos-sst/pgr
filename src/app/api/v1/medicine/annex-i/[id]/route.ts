import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getAnnexICatalogEntry } from "@/shared/server/medicine/annex-i-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Linha do Anexo I da NR-7 (ex.: q1-001), com a fonte e a situação da conferência.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async () => getAnnexICatalogEntry((await context.params).id));
}
