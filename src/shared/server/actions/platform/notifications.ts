"use server";

import type { AppNotification } from "@/shared/domains/platform/notifications";
import { officeAction } from "@/shared/server/office-action";
import {
  getNotifications,
  getNotificationsBadge,
  type NotificationsBadge,
} from "@/shared/server/platform/notifications-core";
import type { ActionResult } from "@/shared/server/result";

export async function listNotificationsAction(): Promise<
  ActionResult<AppNotification[]>
> {
  return officeAction("platform.notifications.list", getNotifications);
}

/**
 * Sino do header (F8 · P9): leitura mínima — quais provedores das Pendências têm algo, num único
 * comando. Espelho de `GET /api/v1/notifications/badge`.
 */
export async function getNotificationsBadgeAction(): Promise<
  ActionResult<NotificationsBadge>
> {
  return officeAction("platform.notifications.badge", getNotificationsBadge);
}
