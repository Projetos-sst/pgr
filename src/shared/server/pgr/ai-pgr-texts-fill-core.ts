import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { QuotaExceededError } from "@/shared/errors/quota-exceeded-error";
import {
  FREE_AI_SUGGESTION_MONTHLY_QUOTA,
  isAiSuggestionAvailable,
} from "@/shared/tenant/plan";
import {
  AI_PGR_TEXTS_FILL_KIND,
  type FilledPgrTexts,
} from "@/shared/domains/pgr/ai-pgr-texts-fill";
import { requestPgrTextsFill } from "@/shared/integrations/agents";
import * as aiRepo from "@/shared/db/repositories/ai-risk-suggestion";
import { fetchPgrTextsFillContext } from "@/shared/db/repositories/ai-pgr-texts-fill";

export type PgrTextsFillResult = { texts: FilledPgrTexts | null };

export async function runPgrTextsFill(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  pgrId: string,
): Promise<PgrTextsFillResult> {
  const context = await fetchPgrTextsFillContext(ctx.tenantId, pgrId);
  if (!context) throw new ReferenceNotFoundError("PGR não encontrado.");

  const used = await aiRepo.countAiUsageInCurrentMonth(
    ctx.tenantId,
    AI_PGR_TEXTS_FILL_KIND,
  );
  if (!isAiSuggestionAvailable(ctx.plan, used)) {
    throw new QuotaExceededError(
      `Limite de ${FREE_AI_SUGGESTION_MONTHLY_QUOTA} sugestões de IA/mês do plano free atingido.`,
    );
  }

  const texts = await requestPgrTextsFill(context);
  if (!texts) return { texts: null };
  await aiRepo.recordAiUsage(ctx.tenantId, AI_PGR_TEXTS_FILL_KIND);
  return { texts };
}
