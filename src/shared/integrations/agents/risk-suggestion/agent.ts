import {
  MAX_SUGGESTIONS,
  suggestedRiskSchema,
  type GesRiskContext,
  type ModelRiskItem,
} from "@/shared/domains/pgr/ai-risk-suggestion";

import { SstAgent } from "../core/sst-agent";
import {
  RISK_SUGGESTION_INSTRUCTIONS,
  buildRiskSuggestionPrompt,
  riskSuggestionOutputSchema,
  type RiskSuggestionOutput,
  type RiskSuggestionPromptOptions,
} from "./prompt";

export type RiskSuggestionRequest = GesRiskContext & RiskSuggestionPromptOptions;

/**
 * **Agente "sugestão de riscos" (NR-01/GRO).** Recebe o contexto **não-PII** de um GES
 * (processo, ambiente, títulos de função) e devolve riscos ocupacionais candidatos, que o
 * usuário revisa e aceita antes de virarem rascunho em `risks`.
 */
export class RiskSuggestionAgent extends SstAgent<
  RiskSuggestionRequest,
  RiskSuggestionOutput,
  ModelRiskItem[]
> {
  readonly id = "risk-suggestion";
  readonly name = "Sugestão de riscos ocupacionais";
  readonly instructions = RISK_SUGGESTION_INSTRUCTIONS;
  readonly outputSchema = riskSuggestionOutputSchema;

  readonly maxOutputTokens = 8192;
  readonly timeoutMs = 60_000;

  buildPrompt(request: RiskSuggestionRequest): string {
    return buildRiskSuggestionPrompt(request, request);
  }

  parseOutput(raw: RiskSuggestionOutput): ModelRiskItem[] {
    return raw.risks
      .flatMap((risk) => {
        const parsed = suggestedRiskSchema.safeParse(risk);
        return parsed.success ? [{ ...parsed.data, item: risk.item }] : [];
      })
      .slice(0, MAX_SUGGESTIONS);
  }
}

export const riskSuggestionAgent = new RiskSuggestionAgent();
