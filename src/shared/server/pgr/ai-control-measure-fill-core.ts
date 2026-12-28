import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  AI_CONTROL_MEASURE_KIND,
  controlMeasureFillFocusSchema,
  type SuggestedControlMeasure,
  withLevelNames,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { suggestMeasureDeadline } from "@/shared/domains/pgr/control-measure-deadline";
import { requestControlMeasureFill } from "@/shared/integrations/agents";
import * as aiRepo from "@/shared/db/repositories/ai-risk-suggestion";
import { fetchRiskControlContext } from "@/shared/db/repositories/ai-control-measures";

import { assertControlMeasureQuota } from "./ai-control-measure-core";

export type ControlMeasureFillResult = {
  measure: SuggestedControlMeasure | null;
  suggestedDeadline: string | null;
};

export async function runControlMeasureFill(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  riskId: string,
  input: unknown,
): Promise<ControlMeasureFillResult> {
  const focus = controlMeasureFillFocusSchema.parse(input);

  const context = await fetchRiskControlContext(ctx.tenantId, riskId);
  if (!context) throw new ReferenceNotFoundError("Risco não encontrado.");

  await assertControlMeasureQuota(ctx);

  const proposed = await requestControlMeasureFill(context, focus);
  const measure = proposed.find((m) => m.controlLevel === focus.controlLevel);
  if (!measure) return { measure: null, suggestedDeadline: null };

  await aiRepo.recordAiUsage(ctx.tenantId, AI_CONTROL_MEASURE_KIND);
  return {
    measure: withLevelNames(measure),
    suggestedDeadline: suggestMeasureDeadline(context.classification, todayInSaoPaulo()),
  };
}
