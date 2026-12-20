import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { QuotaExceededError } from "@/shared/errors/quota-exceeded-error";
import {
  FREE_AI_SUGGESTION_MONTHLY_QUOTA,
  isAiSuggestionAvailable,
} from "@/shared/tenant/plan";
import {
  AI_ERGONOMIC_EVALUATION_FILL_KIND,
  fitErgonomicToRisk,
  type FilledErgonomicEvaluation,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";
import { requestErgonomicEvaluationFill } from "@/shared/integrations/agents";
import * as aiRepo from "@/shared/db/repositories/ai-risk-suggestion";
import { fetchErgonomicEvaluationFillContext } from "@/shared/db/repositories/ai-ergonomic-evaluation-fill";

export type ErgonomicEvaluationFillResult = {
  evaluation: FilledErgonomicEvaluation | null;
};

export async function runErgonomicEvaluationFill(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  riskId: string,
): Promise<ErgonomicEvaluationFillResult> {
  const context = await fetchErgonomicEvaluationFillContext(ctx.tenantId, riskId);
  if (!context) throw new ReferenceNotFoundError("Risco não encontrado.");

  const used = await aiRepo.countAiUsageInCurrentMonth(
    ctx.tenantId,
    AI_ERGONOMIC_EVALUATION_FILL_KIND,
  );
  if (!isAiSuggestionAvailable(ctx.plan, used)) {
    throw new QuotaExceededError(
      `Limite de ${FREE_AI_SUGGESTION_MONTHLY_QUOTA} sugestões de IA/mês do plano free atingido.`,
    );
  }

  const evaluation = await requestErgonomicEvaluationFill(context);
  if (!evaluation) return { evaluation: null };
  await aiRepo.recordAiUsage(ctx.tenantId, AI_ERGONOMIC_EVALUATION_FILL_KIND);
  return { evaluation: fitErgonomicToRisk(evaluation, context.risk) };
}
