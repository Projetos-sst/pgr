import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getNotificationsBadge } from "@/shared/server/platform/notifications-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mesmo núcleo de `getNotificationsBadgeAction`: `{ keys, failed }` (F8 · P9). */
export function GET(req: NextRequest) {
  return restHandler(req, getNotificationsBadge);
}
