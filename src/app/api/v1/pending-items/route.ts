import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getPendingItems } from "@/shared/server/platform/pending-items-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mesmo núcleo de `getPendingItemsAction`: grupos legados + `providers[]` (F8 · P9). */
export function GET(req: NextRequest) {
  return restHandler(req, getPendingItems);
}
