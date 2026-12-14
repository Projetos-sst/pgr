"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  getCustodyTransfer,
  listAssignmentsWithoutTransfer,
  listCompanyCustodyTransfers,
  openManualCustodyTransfer,
  recordCustodyTransferEvent,
} from "@/shared/server/medicine/custody-transfer-core";

/**
 * Termo de transferência de prontuários (NOB-110, F6b, lacuna 3). Mesmo núcleo do REST. A
 * auditoria grava só operação, escritório e conta.
 */
export async function listCustodyTransfersAction(companyId: string) {
  return officeAction("medicine.custody_transfers.list", (ctx) =>
    listCompanyCustodyTransfers(ctx, companyId),
  );
}

export async function listAssignmentsWithoutTransferAction(companyId: string) {
  return officeAction("medicine.custody_transfers.without_term", (ctx) =>
    listAssignmentsWithoutTransfer(ctx, companyId),
  );
}

export async function getCustodyTransferAction(id: string) {
  return officeAction("medicine.custody_transfers.get", (ctx) =>
    getCustodyTransfer(ctx, id),
  );
}

export async function openCustodyTransferAction(companyId: string, input: unknown) {
  return officeAction(
    "medicine.custody_transfers.open",
    async (ctx) => {
      const view = await openManualCustodyTransfer(ctx, companyId, input);
      revalidatePath(`/companies/${companyId}/pcmso-coordinator`);
      return view;
    },
    { audit: true },
  );
}

export async function recordCustodyTransferEventAction(id: string, input: unknown) {
  return officeAction(
    "medicine.custody_transfers.event",
    async (ctx) => {
      const view = await recordCustodyTransferEvent(ctx, id, input);
      revalidatePath(`/custody-transfers/${id}`);
      revalidatePath("/pending-items");
      return view;
    },
    { audit: true },
  );
}
