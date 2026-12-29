"use server";
import { revalidatePath } from "next/cache";

import { officeAction } from "@/shared/server/office-action";
import {
  canActAsPcmsoCoordinator,
  canInterpretProcedureResults,
  confirmCompanyOrigin,
  confirmExaminerConclusion,
  listExaminerConclusions,
  generateDocument,
  getAsoReadiness,
  getDocument,
  listDocuments,
  listProcedureReuses,
  listProcedureWaivers,
  recordProcedureReuse,
  recordProcedureWaiver,
  removeProcedure,
  revokeProcedureReuse,
  revokeProcedureWaiver,
} from "@/shared/server/medicine/aso-core";
import {
  canReleaseExternalAso,
  externalConferenceExam,
  listExternalReleases,
  recordExternalRelease,
  revokeExternalRelease,
  signedAsoDownload,
  signedAsoFields,
} from "@/shared/server/medicine/aso-signed-core";
import {
  addProcedureForViewer,
  listProceduresForViewer,
  listSignedAsosForViewer,
  previewExternalConferenceForViewer,
  registerSignedAsoForViewer,
  setProcedureResultStatusForViewer,
} from "@/shared/server/medicine/clinical-interpretation-views";
import {
  asoDeliveryFields,
  deliveryEvidenceDownload,
  listDeliveries,
  registerDelivery,
  reviewDeliveryEvidence,
  voidDelivery,
} from "@/shared/server/medicine/aso-delivery-core";
import {
  canRecordSpecificAptitudes,
  getSpecificAptitudes,
  putSpecificAptitudes,
} from "@/shared/server/medicine/specific-aptitudes-core";

const asoPath = (examId: string) => `/health-exams/${examId}/aso`;

export async function getAsoReadinessAction(examId: string) {
  return officeAction("medicine.aso.readiness", (ctx) => getAsoReadiness(ctx, examId));
}

export async function listExamProceduresAction(examId: string) {
  return officeAction("medicine.exam_procedures.list", (ctx) =>
    listProceduresForViewer(ctx, examId),
  );
}

export async function addExamProcedureAction(examId: string, input: unknown) {
  return officeAction(
    "medicine.exam_procedures.add",
    async (ctx) => {
      const row = await addProcedureForViewer(ctx, examId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function setExamProcedureResultStatusAction(
  examId: string,
  procedureId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.exam_procedures.result_status",
    async (ctx) => {
      const row = await setProcedureResultStatusForViewer(
        ctx,
        examId,
        procedureId,
        input,
      );
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function removeExamProcedureAction(examId: string, procedureId: string) {
  return officeAction(
    "medicine.exam_procedures.remove",
    async (ctx) => {
      await removeProcedure(ctx, examId, procedureId);
      revalidatePath(asoPath(examId));
    },
    { audit: true },
  );
}

export async function listAsoDocumentsAction(examId: string) {
  return officeAction("medicine.aso_documents.list", (ctx) => listDocuments(ctx, examId));
}

export async function getAsoDocumentAction(id: string) {
  return officeAction("medicine.aso_documents.get", (ctx) => getDocument(ctx, id));
}

export async function generateAsoDocumentAction(examId: string) {
  return officeAction(
    "medicine.aso_documents.generate",
    async (ctx) => {
      const doc = await generateDocument(ctx, examId);
      revalidatePath(asoPath(examId));
      return doc;
    },
    { audit: true },
  );
}

export async function confirmExamCompanyOriginAction(examId: string, input: unknown) {
  return officeAction(
    "medicine.exam_origin.confirm",
    async (ctx) => {
      const row = await confirmCompanyOrigin(ctx, examId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function listExaminerConclusionsAction(examId: string) {
  return officeAction("medicine.aso_examiner_conclusions.list", (ctx) =>
    listExaminerConclusions(ctx, examId),
  );
}

export async function confirmExaminerConclusionAction(examId: string, input: unknown) {
  return officeAction(
    "medicine.aso_examiner_conclusions.confirm",
    async (ctx) => {
      const row = await confirmExaminerConclusion(ctx, examId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

// ── Dispensa fundamentada de complementar previsto (NOB-110) ─────────────────

export async function listProcedureWaiversAction(examId: string) {
  return officeAction("medicine.aso_waivers.list", (ctx) =>
    listProcedureWaivers(ctx, examId),
  );
}

export async function recordProcedureWaiverAction(examId: string, input: unknown) {
  return officeAction(
    "medicine.aso_waivers.record",
    async (ctx) => {
      const row = await recordProcedureWaiver(ctx, examId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function revokeProcedureWaiverAction(
  examId: string,
  waiverId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.aso_waivers.revoke",
    async (ctx) => {
      const row = await revokeProcedureWaiver(ctx, examId, waiverId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

// ── Aproveitamento de complementar no admissional (NR-7 7.5.17) ──────────────

export async function canActAsPcmsoCoordinatorAction(examId: string) {
  return officeAction("medicine.aso_coordinator.eligibility", (ctx) =>
    canActAsPcmsoCoordinator(ctx, examId),
  );
}

export async function canInterpretProcedureResultsAction(examId: string) {
  return officeAction("medicine.aso_interpretation.eligibility", (ctx) =>
    canInterpretProcedureResults(ctx, examId),
  );
}

export async function listProcedureReusesAction(examId: string) {
  return officeAction("medicine.aso_reuses.list", (ctx) =>
    listProcedureReuses(ctx, examId),
  );
}

export async function recordProcedureReuseAction(examId: string, input: unknown) {
  return officeAction(
    "medicine.aso_reuses.record",
    async (ctx) => {
      const row = await recordProcedureReuse(ctx, examId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function revokeProcedureReuseAction(
  examId: string,
  reuseId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.aso_reuses.revoke",
    async (ctx) => {
      const row = await revokeProcedureReuse(ctx, examId, reuseId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

// ── ASO assinado arquivado (NOB-163) ─────────────────────────────────────────

export async function listSignedAsosAction(examId: string) {
  return officeAction("medicine.aso_signed.list", (ctx) =>
    listSignedAsosForViewer(ctx, examId),
  );
}

/** FormData: `file` (PDF assinado) + campos de `asoSignedInputSchema`. */
export async function registerSignedAsoAction(examId: string, form: FormData) {
  return officeAction(
    "medicine.aso_signed.register",
    async (ctx) => {
      const raw = form.get("file");
      const row = await registerSignedAsoForViewer(
        ctx,
        examId,
        signedAsoFields(form),
        raw instanceof File ? raw : null,
      );
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function getSignedAsoDownloadAction(id: string) {
  return officeAction("medicine.aso_signed.download", (ctx) =>
    signedAsoDownload(ctx, id),
  );
}

// ── Conferência de 6 campos e liberação clínica do ASO externo (NOB-163, P4) ─

/** Dados do exame para comparar com o documento externo (não preenchem o formulário). */
export async function getExternalConferenceExamAction(examId: string) {
  return officeAction("medicine.aso_external.exam", (ctx) =>
    externalConferenceExam(ctx, examId),
  );
}

/** Conferência prévia, sem gravar: divergências dos 6 campos e pendência clínica. */
export async function previewExternalConferenceAction(examId: string, input: unknown) {
  return officeAction("medicine.aso_external.conference", (ctx) =>
    previewExternalConferenceForViewer(ctx, examId, input),
  );
}

export async function canReleaseExternalAsoAction(examId: string) {
  return officeAction("medicine.aso_external_release.eligibility", (ctx) =>
    canReleaseExternalAso(ctx, examId),
  );
}

export async function listExternalReleasesAction(examId: string, signedId: string) {
  return officeAction("medicine.aso_external_release.list", (ctx) =>
    listExternalReleases(ctx, examId, signedId),
  );
}

export async function recordExternalReleaseAction(
  examId: string,
  signedId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.aso_external_release.record",
    async (ctx) => {
      const row = await recordExternalRelease(ctx, examId, signedId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function revokeExternalReleaseAction(
  examId: string,
  signedId: string,
  releaseId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.aso_external_release.revoke",
    async (ctx) => {
      const row = await revokeExternalRelease(ctx, examId, signedId, releaseId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

// ── Entrega do ASO ao trabalhador (NOB-165) ──────────────────────────────────

export async function listAsoDeliveriesAction(examId: string) {
  return officeAction("medicine.aso_delivery.list", (ctx) => listDeliveries(ctx, examId));
}

/** FormData: kind, method?, channelDescription?, occurredAt, evidenceReference?, evidenceKind?, evidence? */
export async function registerAsoDeliveryAction(examId: string, form: FormData) {
  return officeAction(
    "medicine.aso_delivery.register",
    async (ctx) => {
      const raw = form.get("evidence");
      const row = await registerDelivery(
        ctx,
        examId,
        asoDeliveryFields(form),
        raw instanceof File ? raw : null,
      );
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function voidAsoDeliveryAction(
  examId: string,
  deliveryId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.aso_delivery.void",
    async (ctx) => {
      const row = await voidDelivery(ctx, examId, deliveryId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

export async function getAsoDeliveryEvidenceAction(id: string) {
  return officeAction("medicine.aso_delivery.evidence", (ctx) =>
    deliveryEvidenceDownload(ctx, id),
  );
}

/** Conferência do comprovante: { method, result, reference }; o revisor é o usuário da sessão. */
export async function reviewAsoDeliveryEvidenceAction(
  examId: string,
  deliveryId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.aso_delivery.review",
    async (ctx) => {
      const row = await reviewDeliveryEvidence(ctx, examId, deliveryId, input);
      revalidatePath(asoPath(examId));
      return row;
    },
    { audit: true },
  );
}

// ── Aptidões para atividades específicas (NOB-110, NR-7 7.5.19.2) ────────────

export async function getSpecificAptitudesAction(examId: string) {
  return officeAction("medicine.specific_aptitudes.list", (ctx) =>
    getSpecificAptitudes(ctx, examId),
  );
}

export async function canRecordSpecificAptitudesAction(examId: string) {
  return officeAction("medicine.specific_aptitudes.eligibility", (ctx) =>
    canRecordSpecificAptitudes(ctx, examId),
  );
}

/** Só o médico examinador do exame (conta vinculada); owner e equipe recebem FORBIDDEN. */
export async function putSpecificAptitudesAction(examId: string, input: unknown) {
  return officeAction(
    "medicine.specific_aptitudes.put",
    async (ctx) => {
      const rows = await putSpecificAptitudes(ctx, examId, input);
      revalidatePath(asoPath(examId));
      return rows;
    },
    { audit: true },
  );
}
