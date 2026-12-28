"use server";

import type { DashboardSummary } from "@/shared/domains/platform/dashboard";
import { officeAction } from "@/shared/server/office-action";
import { getDashboardSummary } from "@/shared/server/platform/dashboard-core";
import type { ActionResult } from "@/shared/server/result";

export async function getDashboardSummaryAction(): Promise<
  ActionResult<DashboardSummary>
> {
  return officeAction("platform.dashboard.summary", getDashboardSummary);
}
