"use server";

import { revalidatePath } from "next/cache";

import { fetchGesKnownRisks } from "@/shared/db/repositories/ai-risk-suggestion";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import type {
  AcceptSuggestedRisksInput,
  KnownRisk,
  RiskFillFocusInput,
  SuggestRisksInput,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import {
  runAcceptSuggestedRisks,
  runFillRisk,
  runSuggestRisks,
  type AcceptSuggestedRisksResult,
  type FillRiskResult,
  type SuggestRisksResult,
} from "@/shared/server/pgr/ai-risk-suggestion-core";

const RISKS_PATH = "/risks";

/**
 * US1 — Sugere riscos por IA para um GES (não persiste nada; retorna rascunhos para
 * revisão). Gate de papel + isolamento + cota + LLM ficam no core compartilhado.
 */
export async function suggestRisks(
  gesId: string,
  input?: SuggestRisksInput,
): Promise<ActionResult<SuggestRisksResult>> {
  return officeAction(
    "pgr.ai_risk_suggestion.suggest",
    (ctx) => runSuggestRisks(ctx, gesId, input),
    { audit: true },
  );
}

export async function listGesKnownRisksAction(
  gesId: string,
): Promise<ActionResult<KnownRisk[]>> {
  return officeAction("pgr.ai_risk_suggestion.known_risks", (ctx) =>
    fetchGesKnownRisks(ctx.tenantId, gesId),
  );
}

export async function fillRisk(
  gesId: string,
  focus: RiskFillFocusInput,
): Promise<ActionResult<FillRiskResult>> {
  return officeAction(
    "pgr.ai_risk_suggestion.fill",
    (ctx) => runFillRisk(ctx, gesId, focus),
    {
      audit: true,
    },
  );
}

/**
 * US1 — Persiste as sugestões selecionadas/revisadas como rascunhos em `risks`
 * (reusa `createRisk`). Revalida a listagem de riscos após inserir.
 */
export async function acceptSuggestedRisks(
  gesId: string,
  input: AcceptSuggestedRisksInput,
): Promise<ActionResult<AcceptSuggestedRisksResult>> {
  return officeAction(
    "pgr.ai_risk_suggestion.accept",
    async (ctx) => {
      const result = await runAcceptSuggestedRisks(ctx, gesId, input);
      revalidatePath(RISKS_PATH);
      return result;
    },
    { audit: true },
  );
}
