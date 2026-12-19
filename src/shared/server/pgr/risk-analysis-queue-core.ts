import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type { GesRiskItem } from "@/shared/domains/pgr/ges-risks";
import {
  buildAnalysisQueue,
  estimateAiQuotaUse,
  type AiQuotaEstimate,
  type AiQuotaKindStatus,
  type RiskAnalysisQueueItem,
} from "@/shared/domains/pgr/risk-analysis-queue";
import { PAGE_SIZE_MAX } from "@/shared/pagination";
import { aiSuggestionMonthlyLimit } from "@/shared/tenant/plan";
import * as aiRepo from "@/shared/db/repositories/ai-risk-suggestion";
import { listGesRisks } from "@/shared/db/repositories/ges-risks";

export type GesAnalysisQueue = {
  queue: RiskAnalysisQueueItem[];
  quota: AiQuotaEstimate;
};

async function loadAllGesRisks(tenantId: string, gesId: string): Promise<GesRiskItem[]> {
  const items: GesRiskItem[] = [];
  let total = 0;
  let fetched = 0;
  let page = 1;
  do {
    const result = await listGesRisks(tenantId, gesId, { page, pageSize: PAGE_SIZE_MAX });
    items.push(...result.rows);
    total = result.total;
    fetched = result.rows.length;
    page += 1;
  } while (fetched > 0 && items.length < total);
  return items;
}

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
  const items = await loadAllGesRisks(ctx.tenantId, gesId);
  const queue = buildAnalysisQueue(items);
  const statuses = await Promise.all([
    loadKindStatus(ctx, AI_RISK_ASSESSMENT_FILL_KIND),
    loadKindStatus(ctx, AI_CONTROL_MEASURE_KIND),
  ]);
  return { queue, quota: estimateAiQuotaUse(queue, statuses) };
}
