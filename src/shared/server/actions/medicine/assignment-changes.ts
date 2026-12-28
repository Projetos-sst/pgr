"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  listAssignmentChanges,
  previewAssignmentRiskChange,
  recordRiskChangeAssessment,
} from "@/shared/server/medicine/assignment-change-core";

/**
 * Mudança de riscos (NOB-110, F6a, lacuna 5; NR-7 7.5.10). Histórico de lotação, simulação antes
 * de salvar e avaliação do coordenador em vigor. Mesmo núcleo do REST.
 */
export async function listAssignmentChangesAction(employeeId: string) {
  return officeAction("medicine.assignment_changes.list", (ctx) =>
    listAssignmentChanges(ctx, employeeId),
  );
}

export async function previewAssignmentRiskChangeAction(
  employeeId: string,
  input: unknown,
) {
  return officeAction("medicine.assignment_changes.preview", (ctx) =>
    previewAssignmentRiskChange(ctx, employeeId, input),
  );
}

export async function recordRiskChangeAssessmentAction(changeId: string, input: unknown) {
  return officeAction(
    "medicine.assignment_changes.assess",
    async (ctx) => {
      const view = await recordRiskChangeAssessment(ctx, changeId, input);
      revalidatePath(`/employees/${view.employeeId}`);
      return view;
    },
    { audit: true },
  );
}
