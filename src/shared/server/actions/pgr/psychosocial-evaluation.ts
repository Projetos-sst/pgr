"use server";

import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import * as core from "@/shared/server/pgr/psychosocial-evaluation-core";

const paths = (pgrId: string, gesId: string) => [
  `/pgr/${pgrId}`,
  `/pgr/${pgrId}/ges/${gesId}/psychosocial`,
];

function revalidate(pgrId: string, gesId: string) {
  for (const path of paths(pgrId, gesId)) revalidatePath(path);
}

export async function getPsychosocialEvaluationAction(pgrId: string, gesId: string) {
  return officeAction("pgr.psychosocial_evaluation.get", (ctx) =>
    core.getPgrPsychosocialEvaluation(ctx, pgrId, gesId),
  );
}

export async function getPsychosocialScreenAction(pgrId: string, gesId: string) {
  return officeAction("pgr.psychosocial_evaluation.screen", (ctx) =>
    core.getPgrPsychosocialScreen(ctx, pgrId, gesId),
  );
}

export async function savePsychosocialEvaluationAction(
  pgrId: string,
  gesId: string,
  input: unknown,
) {
  return officeAction(
    "pgr.psychosocial_evaluation.save",
    async (ctx) => {
      const record = await core.savePgrPsychosocialEvaluation(ctx, pgrId, gesId, input);
      revalidate(pgrId, gesId);
      return record;
    },
    { audit: true },
  );
}

export async function removePsychosocialEvaluationAction(pgrId: string, gesId: string) {
  return officeAction(
    "pgr.psychosocial_evaluation.remove",
    async (ctx) => {
      const result = await core.removePgrPsychosocialEvaluation(ctx, pgrId, gesId);
      revalidate(pgrId, gesId);
      return result;
    },
    { audit: true },
  );
}
