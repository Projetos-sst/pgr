"use server";

import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import {
  loadGesAnalysisQueue,
  type GesAnalysisQueue,
} from "@/shared/server/pgr/risk-analysis-queue-core";

export async function getGesAnalysisQueueAction(
  gesId: string,
): Promise<ActionResult<GesAnalysisQueue>> {
  return officeAction("pgr.risk_analysis_queue.get", (ctx) =>
    loadGesAnalysisQueue(ctx, gesId),
  );
}
