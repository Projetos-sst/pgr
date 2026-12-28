import {
  parseModelErgonomicEvaluation,
  type ErgonomicEvaluationFillContext,
  type FilledErgonomicEvaluation,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";

import { SstAgent } from "../core/sst-agent";
import {
  ERGONOMIC_EVALUATION_INSTRUCTIONS,
  buildErgonomicEvaluationPrompt,
  ergonomicEvaluationOutputSchema,
  type ErgonomicEvaluationOutput,
} from "./prompt";

export class ErgonomicEvaluationAgent extends SstAgent<
  ErgonomicEvaluationFillContext,
  ErgonomicEvaluationOutput,
  FilledErgonomicEvaluation | null
> {
  readonly id = "ergonomic-evaluation";
  readonly name = "Preenchimento da avaliação ergonômica";
  readonly instructions = ERGONOMIC_EVALUATION_INSTRUCTIONS;
  readonly outputSchema = ergonomicEvaluationOutputSchema;
  readonly maxOutputTokens = 2048;
  readonly timeoutMs = 60_000;

  buildPrompt(ctx: ErgonomicEvaluationFillContext): string {
    return buildErgonomicEvaluationPrompt(ctx);
  }

  parseOutput(raw: ErgonomicEvaluationOutput): FilledErgonomicEvaluation | null {
    return parseModelErgonomicEvaluation(raw);
  }
}

export const ergonomicEvaluationAgent = new ErgonomicEvaluationAgent();
