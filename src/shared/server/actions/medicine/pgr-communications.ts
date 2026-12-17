"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  createPgrCommunication,
  getPgrCommunication,
  listPgrCommunicationScopes,
  listPgrCommunications,
  recordPgrCommunicationEvent,
} from "@/shared/server/medicine/pgr-communication-core";

/**
 * Comunicação da Medicina ao PGR (NOB-110, F6b, lacuna 9). Mesmo núcleo do REST. A auditoria
 * grava só operação, escritório e conta (nada do texto do médico).
 */
export async function listPgrCommunicationsAction(companyId: string) {
  return officeAction("medicine.pgr_communications.list", (ctx) =>
    listPgrCommunications(ctx, companyId),
  );
}

export async function getPgrCommunicationAction(id: string) {
  return officeAction("medicine.pgr_communications.get", (ctx) =>
    getPgrCommunication(ctx, id),
  );
}

export async function listPgrCommunicationScopesAction(companyId: string) {
  return officeAction("medicine.pgr_communications.scopes", (ctx) =>
    listPgrCommunicationScopes(ctx, companyId),
  );
}

export async function createPgrCommunicationAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.pgr_communications.create",
    async (ctx) => {
      const view = await createPgrCommunication(ctx, companyId, input);
      revalidatePath(`/companies/${view.companyId}/pgr-communications`);
      return view;
    },
    { audit: true },
  );
}

export async function recordPgrCommunicationEventAction(id: string, input: unknown) {
  return officeAction(
    "medicine.pgr_communications.event",
    async (ctx) => {
      const view = await recordPgrCommunicationEvent(ctx, id, input);
      revalidatePath(`/companies/${view.companyId}/pgr-communications`);
      revalidatePath(`/companies/${view.companyId}/pgr-communications/${view.id}`);
      revalidatePath("/pending-items");
      return view;
    },
    { audit: true },
  );
}
