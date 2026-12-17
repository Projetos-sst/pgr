"use server";

import { revalidatePath } from "next/cache";

import {
  actionCycleDependents,
  actionCycleHistory,
  baselineActionCycle,
  closeActionCycle,
  createActionCycle,
  createScheduleAction,
  deleteActionCycle,
  deleteScheduleAction,
  getActionCycle,
  getActionScheduleView,
  getScheduleAction,
  listActionCycles,
  listActionSchedulePending,
  listScheduleActions,
  recordScheduleEvent,
  suggestDefaultActionsForCycle,
  updateActionCycle,
  updateScheduleAction,
  voidScheduleEvent,
} from "@/shared/server/medicine/pcmso-action-schedule-core";
import { officeAction } from "@/shared/server/office-action";

/**
 * Cronograma anual de ações do PCMSO (NOB-110, F5a): programado × realizado, só equipe do
 * escritório (`client` → FORBIDDEN). Escritas auditadas. O PDF não tem Server Action (binário).
 */
const revalidate = (companyId: string, cycleId?: string) => {
  revalidatePath(`/companies/${companyId}/pcmso-action-schedule`);
  if (cycleId) revalidatePath(`/companies/${companyId}/pcmso-action-schedule/${cycleId}`);
};

export async function listActionCyclesAction(companyId: string) {
  return officeAction("medicine.pcmso_action_schedule.list_cycles", (ctx) =>
    listActionCycles(ctx, companyId),
  );
}

export async function getActionCycleAction(cycleId: string) {
  return officeAction("medicine.pcmso_action_schedule.get_cycle", (ctx) =>
    getActionCycle(ctx, cycleId),
  );
}

export async function createActionCycleAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_action_schedule.create_cycle",
    async (ctx) => {
      const row = await createActionCycle(ctx, companyId, input);
      revalidate(row.companyId);
      return row;
    },
    { audit: true },
  );
}

export async function updateActionCycleAction(cycleId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_action_schedule.update_cycle",
    async (ctx) => {
      const row = await updateActionCycle(ctx, cycleId, input);
      revalidate(row.companyId, row.id);
      return row;
    },
    { audit: true },
  );
}

export async function deleteActionCycleAction(cycleId: string) {
  return officeAction(
    "medicine.pcmso_action_schedule.delete_cycle",
    async (ctx) => {
      const { cycle } = await getActionCycle(ctx, cycleId);
      await deleteActionCycle(ctx, cycleId);
      revalidate(cycle.companyId);
      return { id: cycleId, companyId: cycle.companyId };
    },
    { audit: true },
  );
}

export async function actionCycleDependentsAction(cycleId: string) {
  return officeAction("medicine.pcmso_action_schedule.dependents", (ctx) =>
    actionCycleDependents(ctx, cycleId),
  );
}

export async function suggestDefaultActionsAction(cycleId: string) {
  return officeAction(
    "medicine.pcmso_action_schedule.suggest",
    async (ctx) => {
      const result = await suggestDefaultActionsForCycle(ctx, cycleId);
      const { cycle } = await getActionCycle(ctx, cycleId);
      revalidate(cycle.companyId, cycleId);
      return result;
    },
    { audit: true },
  );
}

export async function baselineActionCycleAction(cycleId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_action_schedule.baseline",
    async (ctx) => {
      const row = await baselineActionCycle(ctx, cycleId, input);
      revalidate(row.companyId, row.id);
      return row;
    },
    { audit: true },
  );
}

export async function closeActionCycleAction(cycleId: string, input: unknown = {}) {
  return officeAction(
    "medicine.pcmso_action_schedule.close",
    async (ctx) => {
      const row = await closeActionCycle(ctx, cycleId, input);
      revalidate(row.companyId, row.id);
      return row;
    },
    { audit: true },
  );
}

export async function getActionScheduleViewAction(cycleId: string, query: unknown = {}) {
  return officeAction("medicine.pcmso_action_schedule.view", (ctx) =>
    getActionScheduleView(ctx, cycleId, query),
  );
}

export async function listActionSchedulePendingAction(
  cycleId: string,
  query: unknown = {},
) {
  return officeAction("medicine.pcmso_action_schedule.pending", (ctx) =>
    listActionSchedulePending(ctx, cycleId, query),
  );
}

export async function actionCycleHistoryAction(cycleId: string) {
  return officeAction("medicine.pcmso_action_schedule.history", (ctx) =>
    actionCycleHistory(ctx, cycleId),
  );
}

export async function listScheduleActionsAction(cycleId: string) {
  return officeAction("medicine.pcmso_action_schedule.list_actions", (ctx) =>
    listScheduleActions(ctx, cycleId),
  );
}

export async function getScheduleActionAction(actionId: string) {
  return officeAction("medicine.pcmso_action_schedule.get_action", (ctx) =>
    getScheduleAction(ctx, actionId),
  );
}

export async function createScheduleActionAction(cycleId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_action_schedule.create_action",
    async (ctx) => {
      const row = await createScheduleAction(ctx, cycleId, input);
      revalidate(row.companyId, row.cycleId);
      return row;
    },
    { audit: true },
  );
}

export async function updateScheduleActionAction(actionId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_action_schedule.update_action",
    async (ctx) => {
      const row = await updateScheduleAction(ctx, actionId, input);
      revalidate(row.companyId, row.cycleId);
      return row;
    },
    { audit: true },
  );
}

export async function deleteScheduleActionAction(actionId: string) {
  return officeAction(
    "medicine.pcmso_action_schedule.delete_action",
    async (ctx) => {
      const { action } = await getScheduleAction(ctx, actionId);
      await deleteScheduleAction(ctx, actionId);
      revalidate(action.companyId, action.cycleId);
      return { id: actionId, companyId: action.companyId, cycleId: action.cycleId };
    },
    { audit: true },
  );
}

export async function recordScheduleEventAction(actionId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_action_schedule.record_event",
    async (ctx) => {
      const row = await recordScheduleEvent(ctx, actionId, input);
      revalidate(row.companyId, row.cycleId);
      return row;
    },
    { audit: true },
  );
}

export async function voidScheduleEventAction(eventId: string, input: unknown) {
  return officeAction(
    "medicine.pcmso_action_schedule.void_event",
    async (ctx) => {
      const row = await voidScheduleEvent(ctx, eventId, input);
      revalidate(row.companyId, row.cycleId);
      return row;
    },
    { audit: true },
  );
}
