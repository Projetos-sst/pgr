"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  confirmChronicPeriodicity,
  createChronicCondition,
  getChronicCondition,
  listChronicConditions,
  updateChronicCondition,
} from "@/shared/server/medicine/chronic-conditions-core";

const recordPath = (examId: string) => `/health-exams/${examId}/clinical-record`;

// Leitura auditada no banco (clinical_record_access_events, ação chronic_read), sem conteúdo.
export async function listChronicConditionsAction(examId: string) {
  return officeAction(
    "medicine.chronic_conditions.list",
    (ctx) => listChronicConditions(ctx, examId),
    { audit: true },
  );
}

export async function getChronicConditionAction(examId: string, conditionId: string) {
  return officeAction(
    "medicine.chronic_conditions.get",
    (ctx) => getChronicCondition(ctx, examId, conditionId),
    { audit: true },
  );
}

export async function createChronicConditionAction(examId: string, input: unknown) {
  return officeAction(
    "medicine.chronic_conditions.create",
    async (ctx) => {
      const row = await createChronicCondition(ctx, examId, input);
      revalidatePath(recordPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function updateChronicConditionAction(
  examId: string,
  conditionId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.chronic_conditions.update",
    async (ctx) => {
      const row = await updateChronicCondition(ctx, examId, conditionId, input);
      revalidatePath(recordPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function confirmChronicPeriodicityAction(
  examId: string,
  conditionId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.chronic_conditions.confirm_periodicity",
    async (ctx) => {
      const row = await confirmChronicPeriodicity(ctx, examId, conditionId, input);
      revalidatePath(recordPath(examId));
      return row;
    },
    { audit: true },
  );
}
