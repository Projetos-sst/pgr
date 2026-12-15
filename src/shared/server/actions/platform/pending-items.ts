"use server";

import type {
  PendingItemsView,
  PendingOverview,
} from "@/shared/domains/platform/pending-items";
import { officeAction } from "@/shared/server/office-action";
import {
  getPendingItems,
  getPendingOverview,
} from "@/shared/server/platform/pending-items-core";
import type { ActionResult } from "@/shared/server/result";

/** Espelho exato de `GET /api/v1/pending-items`: grupos legados + `providers[]`. */
export async function getPendingItemsAction(): Promise<ActionResult<PendingItemsView>> {
  return officeAction("platform.pending.list", getPendingItems);
}

/**
 * F8 · P9: só `providers[]` (o mesmo campo da REST), para a página `/pending-items`. Não lê os
 * grupos legados: a falha de um provedor nunca derruba a página.
 */
export async function getPendingOverviewAction(): Promise<ActionResult<PendingOverview>> {
  return officeAction("platform.pending.overview", getPendingOverview);
}
