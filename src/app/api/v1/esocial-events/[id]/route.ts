import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getEsocialEvent } from "@/shared/server/esocial/esocial-events-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function GET(req: NextRequest, { params }: Ctx) {
  // S-2220 (NOB-110, auditoria C-08): exige o ASO assinado visível (módulo Medicina) e devolve
  // `stale`/`staleReasons`; demais tipos: `stale: false`.
  return restHandler(req, async (ctx) => getEsocialEvent(ctx, (await params).id));
}
