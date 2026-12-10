"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  createCheckin,
  createDraft,
  deleteDraft,
  getAggregates,
  getCheckin,
  getCheckinContext,
  getProgram,
  getVersion,
  listCheckins,
  listVersions,
  publishVersion,
  replaceDraft,
  saveProgram,
} from "@/shared/server/medicine/fatigue-program-core";

// Programa de fadiga (NOB-142). Escritório lê programa, questionário e agregados; coordenador
// configura; só a equipe de saúde lê e grava check-ins individuais.
const programPath = (companyId: string) => `/companies/${companyId}/fatigue-program`;

export async function getFatigueProgramAction(companyId: string) {
  return officeAction("medicine.fatigue_program.get", (ctx) =>
    getProgram(ctx, companyId),
  );
}

export async function saveFatigueProgramAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.fatigue_program.save",
    async (ctx) => {
      const row = await saveProgram(ctx, companyId, input);
      revalidatePath(programPath(companyId));
      return row;
    },
    { audit: true },
  );
}

export async function listFatigueVersionsAction(companyId: string) {
  return officeAction("medicine.fatigue_questionnaire.list", (ctx) =>
    listVersions(ctx, companyId),
  );
}

export async function getFatigueVersionAction(companyId: string, versionId: string) {
  return officeAction("medicine.fatigue_questionnaire.get", (ctx) =>
    getVersion(ctx, companyId, versionId),
  );
}

export async function createFatigueDraftAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.fatigue_questionnaire.create",
    async (ctx) => {
      const row = await createDraft(ctx, companyId, input);
      revalidatePath(programPath(companyId));
      return row;
    },
    { audit: true },
  );
}

export async function replaceFatigueDraftAction(
  companyId: string,
  versionId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.fatigue_questionnaire.update",
    async (ctx) => {
      const row = await replaceDraft(ctx, companyId, versionId, input);
      revalidatePath(programPath(companyId));
      return row;
    },
    { audit: true },
  );
}

export async function deleteFatigueDraftAction(companyId: string, versionId: string) {
  return officeAction(
    "medicine.fatigue_questionnaire.delete",
    async (ctx) => {
      await deleteDraft(ctx, companyId, versionId);
      revalidatePath(programPath(companyId));
      return null;
    },
    { audit: true },
  );
}

export async function publishFatigueVersionAction(companyId: string, versionId: string) {
  return officeAction(
    "medicine.fatigue_questionnaire.publish",
    async (ctx) => {
      const row = await publishVersion(ctx, companyId, versionId);
      revalidatePath(programPath(companyId));
      return row;
    },
    { audit: true },
  );
}

// Leituras individuais auditadas na fronteira (sem conteúdo).
export async function listFatigueCheckinsAction(
  companyId: string,
  filter: { employeeId?: string } = {},
) {
  return officeAction(
    "medicine.fatigue_checkin.list",
    (ctx) => listCheckins(ctx, companyId, filter),
    { audit: true },
  );
}

export async function getFatigueCheckinAction(companyId: string, checkinId: string) {
  return officeAction(
    "medicine.fatigue_checkin.get",
    (ctx) => getCheckin(ctx, companyId, checkinId),
    { audit: true },
  );
}

export async function getFatigueCheckinContextAction(companyId: string) {
  return officeAction("medicine.fatigue_checkin.context", (ctx) =>
    getCheckinContext(ctx, companyId),
  );
}

export async function createFatigueCheckinAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.fatigue_checkin.create",
    async (ctx) => {
      const row = await createCheckin(ctx, companyId, input);
      revalidatePath(`${programPath(companyId)}/checkins`);
      return row;
    },
    { audit: true },
  );
}

export async function getFatigueAggregatesAction(companyId: string, versionId?: string) {
  return officeAction("medicine.fatigue_program.aggregates", (ctx) =>
    getAggregates(ctx, companyId, versionId),
  );
}
