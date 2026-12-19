import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { QuotaExceededError } from "@/shared/errors/quota-exceeded-error";
import { ValidationError } from "@/shared/errors/validation-error";
import {
  FREE_AI_SUGGESTION_MONTHLY_QUOTA,
  isAiSuggestionAvailable,
} from "@/shared/tenant/plan";
import {
  AI_RISK_SUGGESTION_KIND,
  MAX_SUGGESTIONS,
  acceptSuggestedRisksInputSchema,
  dropKnownRisks,
  hasDraftContent,
  matchSelectedRisks,
  withoutItemNumber,
  riskFillFocusSchema,
  suggestRisksInputSchema,
  toRiskValuesFromSuggestion,
  type AcceptSuggestedRisksInput,
  type GesRiskContext,
  type KnownRisk,
  type RiskFillFocusInput,
  type SelectedRisk,
  type SuggestedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import { requestRiskFill, requestRiskSuggestions } from "@/shared/integrations/agents";
import * as aiRepo from "@/shared/db/repositories/ai-risk-suggestion";
import { createRisks } from "@/shared/db/repositories/risks";

export type SuggestRisksResult = {
  suggestions: SuggestedRisk[];
  missing: SelectedRisk[];
  hasPsychosocial: boolean;
};
export type AcceptSuggestedRisksResult = { created: number; riskIds: string[] };

export type FillRiskResult = { risk: SuggestedRisk | null };

const SELECTION_TOO_BIG_MESSAGE = `Os riscos marcados mais os da revisão passam de ${MAX_SUGGESTIONS}. Salve a revisão ou desmarque alguns.`;
const REVIEW_FULL_MESSAGE = `Você já tem ${MAX_SUGGESTIONS} riscos nesta revisão. Salve antes de pedir mais.`;

async function loadGesContextWithinQuota(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  gesId: string,
): Promise<GesRiskContext> {
  const context = await aiRepo.fetchGesRiskContext(ctx.tenantId, gesId);
  if (!context) throw new ReferenceNotFoundError("GES não encontrado.");

  const used = await aiRepo.countAiUsageInCurrentMonth(
    ctx.tenantId,
    AI_RISK_SUGGESTION_KIND,
  );
  if (!isAiSuggestionAvailable(ctx.plan, used)) {
    throw new QuotaExceededError(
      `Limite de ${FREE_AI_SUGGESTION_MONTHLY_QUOTA} sugestões de IA/mês do plano free atingido.`,
    );
  }
  return context;
}

export async function runSuggestRisks(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  gesId: string,
  input?: unknown,
): Promise<SuggestRisksResult> {
  const data = suggestRisksInputSchema.parse(input ?? {});
  const filledDrafts = data.drafts.filter(hasDraftContent);
  const hasSelection = data.selected.length > 0;
  const limit = MAX_SUGGESTIONS - filledDrafts.length;
  if (hasSelection && data.selected.length > limit) {
    throw new ValidationError(SELECTION_TOO_BIG_MESSAGE);
  }
  if (!hasSelection && limit <= 0) {
    throw new ValidationError(REVIEW_FULL_MESSAGE);
  }

  const context = await loadGesContextWithinQuota(ctx, gesId);
  const saved = await aiRepo.fetchGesKnownRisks(ctx.tenantId, gesId);
  const hasPsychosocial = saved.some((risk) => risk.agentType === "psychosocial");

  if (hasSelection) {
    const items = await requestRiskSuggestions(context, { selected: data.selected });
    const { suggestions, missing } = matchSelectedRisks(data.selected, items);
    if (suggestions.length > 0) {
      await aiRepo.recordAiUsage(ctx.tenantId, AI_RISK_SUGGESTION_KIND);
    }
    return { suggestions, missing, hasPsychosocial };
  }

  const known: KnownRisk[] = [
    ...saved,
    ...filledDrafts.flatMap((draft) =>
      draft.agentType ? [{ ...draft, agentType: draft.agentType }] : [],
    ),
  ];
  const items = await requestRiskSuggestions(context, { known, limit });
  const suggestions = dropKnownRisks(withoutItemNumber(items), known).slice(0, limit);
  if (suggestions.length > 0) {
    await aiRepo.recordAiUsage(ctx.tenantId, AI_RISK_SUGGESTION_KIND);
  }
  return { suggestions, missing: [], hasPsychosocial };
}

export async function runFillRisk(
  ctx: Pick<TenantContext, "tenantId" | "plan">,
  gesId: string,
  focusInput: RiskFillFocusInput,
): Promise<FillRiskResult> {
  const focus = riskFillFocusSchema.parse(focusInput);
  const context = await loadGesContextWithinQuota(ctx, gesId);
  const [first] = await requestRiskFill(context, focus);
  if (!first) return { risk: null };
  await aiRepo.recordAiUsage(ctx.tenantId, AI_RISK_SUGGESTION_KIND);
  return { risk: { ...first, agentType: focus.agentType ?? first.agentType } };
}

export async function runAcceptSuggestedRisks(
  ctx: Pick<TenantContext, "tenantId">,
  gesId: string,
  input: AcceptSuggestedRisksInput,
): Promise<AcceptSuggestedRisksResult> {
  const data = acceptSuggestedRisksInputSchema.parse(input);
  const values = data.suggestions.map((s) => toRiskValuesFromSuggestion(gesId, s));
  const created = await createRisks(ctx.tenantId, values);
  return { created: created.length, riskIds: created.map((risk) => risk.id) };
}
