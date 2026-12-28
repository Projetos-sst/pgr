"use server";

import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import {
  runPgrTextsFill,
  type PgrTextsFillResult,
} from "@/shared/server/pgr/ai-pgr-texts-fill-core";

export async function fillPgrTextsAction(
  pgrId: string,
): Promise<ActionResult<PgrTextsFillResult>> {
  return officeAction("pgr.docx_texts.ai_fill", (ctx) => runPgrTextsFill(ctx, pgrId), {
    audit: true,
  });
}
