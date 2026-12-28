import type { NextRequest } from "next/server";

import { restHandler } from "@/shared/api/rest";
import { getNotifications } from "@/shared/server/platform/notifications-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mesmo núcleo de `listNotificationsAction` (a fonte é a das Pendências, F8 · P9). */
export function GET(req: NextRequest) {
  return restHandler(req, getNotifications);
}
