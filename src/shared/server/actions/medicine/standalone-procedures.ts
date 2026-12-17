"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  annulStandaloneProcedure,
  createStandaloneProcedure,
  getStandaloneProcedure,
  getStandaloneProcedureDependents,
  listResultReceipts,
  listStandaloneProcedures,
  recordResultReceipt,
  resultReceiptEvidenceDownload,
  resultReceiptFields,
  updateStandaloneProcedure,
  voidResultReceipt,
  type StandaloneListQuery,
} from "@/shared/server/medicine/standalone-procedures-core";

// Complementar sem exame clínico e recibo de entrega do resultado (NOB-110, F2d; NR-7 7.5.19.3).
// Só a equipe do escritório (officeAction → requireOfficeStaff): o perfil cliente recebe FORBIDDEN.

const LIST_PATH = "/health-exams/complementares";
const detailPath = (id: string) => `${LIST_PATH}/${id}`;

export async function listStandaloneProceduresAction(query: StandaloneListQuery = {}) {
  return officeAction("medicine.standalone_procedure.list", (ctx) =>
    listStandaloneProcedures(ctx, query),
  );
}

export async function getStandaloneProcedureAction(id: string) {
  return officeAction("medicine.standalone_procedure.get", (ctx) =>
    getStandaloneProcedure(ctx, id),
  );
}

export async function createStandaloneProcedureAction(input: unknown) {
  return officeAction(
    "medicine.standalone_procedure.create",
    async (ctx) => {
      const row = await createStandaloneProcedure(ctx, input);
      revalidatePath(LIST_PATH);
      return row;
    },
    { audit: true },
  );
}

/** Situação do resultado (com a data) e clínica: { resultStatus, resultAvailableOn?, clinicId? }. */
export async function updateStandaloneProcedureAction(id: string, input: unknown) {
  return officeAction(
    "medicine.standalone_procedure.update",
    async (ctx) => {
      const row = await updateStandaloneProcedure(ctx, id, input);
      revalidatePath(LIST_PATH);
      revalidatePath(detailPath(id));
      return row;
    },
    { audit: true },
  );
}

/** Anulação auditada no lugar da exclusão: { reason }. Os recibos ficam. */
export async function annulStandaloneProcedureAction(id: string, input: unknown) {
  return officeAction(
    "medicine.standalone_procedure.annul",
    async (ctx) => {
      const event = await annulStandaloneProcedure(ctx, id, input);
      revalidatePath(LIST_PATH);
      revalidatePath(detailPath(id));
      return event;
    },
    { audit: true },
  );
}

export async function getStandaloneProcedureDependentsAction(id: string) {
  return officeAction("medicine.standalone_procedure.dependents", (ctx) =>
    getStandaloneProcedureDependents(ctx, id),
  );
}

export async function listResultReceiptsAction(procedureId: string) {
  return officeAction("medicine.result_receipt.list", (ctx) =>
    listResultReceipts(ctx, procedureId),
  );
}

/**
 * FormData: kind (delivered | physical_copy_requested), occurredAt, method?, channelDescription?,
 * deliveredByKind?, deliveredByName?, evidenceKind?, evidence? (recibo assinado; nunca o laudo).
 */
export async function recordResultReceiptAction(procedureId: string, form: FormData) {
  return officeAction(
    "medicine.result_receipt.record",
    async (ctx) => {
      const raw = form.get("evidence");
      const row = await recordResultReceipt(
        ctx,
        procedureId,
        resultReceiptFields(form),
        raw instanceof File ? raw : null,
      );
      revalidatePath(LIST_PATH);
      revalidatePath(detailPath(procedureId));
      return row;
    },
    { audit: true },
  );
}

/** Correção de um registro anterior: { reason }. */
export async function voidResultReceiptAction(
  procedureId: string,
  receiptId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.result_receipt.void",
    async (ctx) => {
      const row = await voidResultReceipt(ctx, procedureId, receiptId, input);
      revalidatePath(LIST_PATH);
      revalidatePath(detailPath(procedureId));
      return row;
    },
    { audit: true },
  );
}

export async function getResultReceiptEvidenceAction(receiptId: string) {
  return officeAction("medicine.result_receipt.evidence", (ctx) =>
    resultReceiptEvidenceDownload(ctx, receiptId),
  );
}
