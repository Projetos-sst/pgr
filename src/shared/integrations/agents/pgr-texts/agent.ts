import {
  parseModelPgrTexts,
  type FilledPgrTexts,
  type PgrTextsFillContext,
} from "@/shared/domains/pgr/ai-pgr-texts-fill";

import { SstAgent } from "../core/sst-agent";
import {
  PGR_TEXTS_INSTRUCTIONS,
  buildPgrTextsPrompt,
  pgrTextsOutputSchema,
  type PgrTextsOutput,
} from "./prompt";

export class PgrTextsAgent extends SstAgent<
  PgrTextsFillContext,
  PgrTextsOutput,
  FilledPgrTexts | null
> {
  readonly id = "pgr-texts";
  readonly name = "Preenchimento dos textos do PGR";
  readonly instructions = PGR_TEXTS_INSTRUCTIONS;
  readonly outputSchema = pgrTextsOutputSchema;
  readonly maxOutputTokens = 2048;
  readonly timeoutMs = 60_000;

  buildPrompt(ctx: PgrTextsFillContext): string {
    return buildPgrTextsPrompt(ctx);
  }

  parseOutput(raw: PgrTextsOutput): FilledPgrTexts | null {
    return parseModelPgrTexts(raw);
  }
}

export const pgrTextsAgent = new PgrTextsAgent();
