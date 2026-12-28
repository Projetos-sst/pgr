import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import {
  buildAnalysisQueue,
  estimateAiQuotaUse,
  type AiQuotaEstimate,
  type AiQuotaKindStatus,
  type RiskAnalysisQueueItem,
} from "@/shared/domains/pgr/risk-analysis-queue";
import { aiSuggestionMonthlyLimit } from "@/shared/tenant/plan";
import * as aiRepo from "@/shared/db/repositories/ai-risk-suggestion";
import { listAllGesRisks } from "@/shared/db/repositories/ges-risks";

export type GesAnalysisQueue = {
  queue: RiskAnalysisQueueItem[];
  quota: AiQuotaEstimate;
};

async function loadKindStatus(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  kind: string,
): Promise<AiQuotaKindStatus> {
  const used = await aiRepo.countAiUsageInCurrentMonth(ctx.tenantId, kind);
  return { kind, used, limit: aiSuggestionMonthlyLimit(ctx.plan) };
}

export async function loadGesAnalysisQueue(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  gesId: string,
): Promise<GesAnalysisQueue> {
  const items = await listAllGesRisks(ctx.tenantId, gesId);
  const queue = buildAnalysisQueue(items);
  const statuses = await Promise.all([
    loadKindStatus(ctx, AI_RISK_ASSESSMENT_FILL_KIND),
    loadKindStatus(ctx, AI_CONTROL_MEASURE_KIND),
  ]);
  return { queue, quota: estimateAiQuotaUse(queue, statuses) };
}
