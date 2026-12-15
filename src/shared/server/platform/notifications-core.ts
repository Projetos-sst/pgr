import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  buildNotifications,
  type AppNotification,
} from "@/shared/domains/platform/notifications";

import { getPendingOverview } from "./pending-items-core";

export { getNotificationsBadge, type NotificationsBadge } from "./pending-items-core";

/**
 * Notificações da sessão (F8 · P9, G-36): a MESMA fonte das Pendências (`getPendingOverview`),
 * com o mesmo escopo por papel, área e empresa. Núcleo comum da Server Action e da REST.
 */
export async function getNotifications(ctx: TenantContext): Promise<AppNotification[]> {
  const { providers } = await getPendingOverview(ctx);
  return buildNotifications(providers);
}
