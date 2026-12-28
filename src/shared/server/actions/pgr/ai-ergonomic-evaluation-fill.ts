"use server";

import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import {
  runErgonomicEvaluationFill,
  type ErgonomicEvaluationFillResult,
} from "@/shared/server/pgr/ai-ergonomic-evaluation-fill-core";

export async function fillErgonomicEvaluationAction(
  riskId: string,
): Promise<ActionResult<ErgonomicEvaluationFillResult>> {
  return officeAction(
    "pgr.ergonomic_evaluations.ai_fill",
    (ctx) => runErgonomicEvaluationFill(ctx, riskId),
    { audit: true },
  );
}
