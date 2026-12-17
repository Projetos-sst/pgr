import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { listCompanyCatNotices } from "@/shared/server/medicine/cat-notice-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

// Indicações de CAT da empresa (NOB-110, F6b), com a situação. Empresa sem Medicina → 403.
export function GET(req: NextRequest, context: Context) {
  return restHandler(req, async (ctx) =>
    listCompanyCatNotices(ctx, (await context.params).id),
  );
}
