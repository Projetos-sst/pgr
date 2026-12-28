import "server-only";

import { createHash, randomUUID } from "node:crypto";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/standalone-procedures";
import {
  checkDeliveryEvidence,
  EVIDENCE_EXTENSIONS,
} from "@/shared/domains/medicine/aso-delivery";
import {
  resultReceiptContentHash,
  type ResultReceiptContent,
} from "@/shared/domains/medicine/result-receipt-content";
import {
  buildResultReceiptHtml,
  type ArchivedResultReceiptContent,
} from "@/shared/domains/medicine/result-receipt-template";
import {
  RESULT_RECEIPT_EVIDENCE_KINDS,
  resultReceiptInputSchema,
  resultReceiptVoidSchema,
  standaloneAnnulmentSchema,
  standaloneProcedureInputSchema,
  standaloneProcedureUpdateSchema,
  STANDALONE_STATES,
  type ResultReceiptEvidenceKindValue,
  type StandaloneProcedureState,
} from "@/shared/domains/medicine/standalone-procedures";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { ValidationError } from "@/shared/errors/validation-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import {
  getSignedDownloadUrl,
  putAsoDeliveryEvidence,
  removeDocumentObject,
  resultReceiptEvidencePath,
  SIGNED_DOWNLOAD_URL_TTL_SECONDS,
} from "@/shared/integrations/storage/documents-storage";

/**
 * Complementar sem exame clínico e recibo de entrega do resultado (NOB-110, F2d; NR-7 7.5.19.3).
 * Núcleo único da Server Action e do REST: validação, comprovante (tipo pelos bytes, SHA-256 no
 * servidor, caminho do tenant), PDF do recibo pelo pipeline do ASO (HTML + Gotenberg) e URL
 * assinada curta. Não toca ASO, readiness, impressões digitais nem S-2220.
 */

const procedureUuid = (id: string) => requiredUuid("Complementar inválido.").parse(id);
const receiptUuid = (id: string) => requiredUuid("Registro inválido.").parse(id);

export type StandaloneListQuery = {
  employeeId?: string | null;
  companyId?: string | null;
  status?: string | null;
  includeAnnulled?: boolean | string | null;
  page?: number;
  pageSize?: number;
};

export function listStandaloneProcedures(
  ctx: TenantContext,
  query: StandaloneListQuery = {},
) {
  const uuidOrUndefined = (value: string | null | undefined, message: string) =>
    value ? requiredUuid(message).parse(value) : undefined;
  const status = query.status || undefined;
  if (status && !STANDALONE_STATES.includes(status as StandaloneProcedureState))
    throw new ValidationError("Situação inválida.");
  return repo.listStandaloneProcedures(ctx, {
    employeeId: uuidOrUndefined(query.employeeId, "Funcionário inválido."),
    companyId: uuidOrUndefined(query.companyId, "Empresa inválida."),
    status: status as StandaloneProcedureState | undefined,
    includeAnnulled: query.includeAnnulled === true || query.includeAnnulled === "true",
    page: query.page,
    pageSize: query.pageSize,
  });
}

export function getStandaloneProcedure(ctx: TenantContext, id: string) {
  return repo.getStandaloneProcedure(ctx, procedureUuid(id));
}

export function createStandaloneProcedure(ctx: TenantContext, input: unknown) {
  return repo.createStandaloneProcedure(ctx, standaloneProcedureInputSchema.parse(input));
}

export function updateStandaloneProcedure(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  return repo.updateStandaloneProcedure(
    ctx,
    procedureUuid(id),
    standaloneProcedureUpdateSchema.parse(input),
  );
}

export function annulStandaloneProcedure(ctx: TenantContext, id: string, input: unknown) {
  const { reason } = standaloneAnnulmentSchema.parse(input);
  return repo.annulStandaloneProcedure(ctx, procedureUuid(id), reason);
}

export function getStandaloneProcedureDependents(ctx: TenantContext, id: string) {
  return repo.getStandaloneProcedureDependents(ctx, procedureUuid(id));
}

export function listResultReceipts(ctx: TenantContext, procedureId: string) {
  return repo.listResultReceipts(ctx, procedureUuid(procedureId));
}

/** Campos do formulário multipart (o comprovante vem à parte, em `evidence`). */
export function resultReceiptFields(form: FormData) {
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  return {
    kind: text("kind"),
    occurredAt: text("occurredAt") ?? "",
    method: text("method"),
    channelDescription: text("channelDescription"),
    deliveredByKind: text("deliveredByKind"),
    deliveredByName: text("deliveredByName"),
    evidenceKind: text("evidenceKind"),
  };
}

/**
 * Registra a entrega do resultado (ou o pedido de via física). Com comprovante: tipo conferido
 * pelos bytes, SHA-256 no servidor, arquivo no caminho do tenant; se o registro falhar, o arquivo
 * é removido. O comprovante é o recibo assinado ou o comprovante do canal — nunca o laudo.
 */
export async function recordResultReceipt(
  ctx: TenantContext,
  procedureId: string,
  fields: unknown,
  evidenceFile: File | null,
) {
  const id = procedureUuid(procedureId);
  const input = resultReceiptInputSchema.parse(fields);
  const recordId = randomUUID();
  // Pré-conferência (sem trava) antes do upload: sem arquivo órfão de registro recusado.
  const current = await repo.listResultReceipts(ctx, id);
  if (current.summary.state === "annulled")
    throw new ValidationError(
      current.summary.deliveryBlockedReason ?? "Registro anulado.",
    );
  if (input.kind === "delivered" && current.summary.deliveryBlockedReason)
    throw new ValidationError(current.summary.deliveryBlockedReason);
  let evidence: repo.ResultReceiptEvidenceFile | null = null;
  if (evidenceFile && evidenceFile.size > 0) {
    if (input.kind !== "delivered")
      throw new ValidationError("Comprovante só acompanha uma entrega.");
    const kind = input.evidenceKind as ResultReceiptEvidenceKindValue | undefined;
    if (!kind || !RESULT_RECEIPT_EVIDENCE_KINDS.includes(kind))
      throw new ValidationError("Informe o tipo do comprovante anexado.");
    const bytes = new Uint8Array(await evidenceFile.arrayBuffer());
    const check = checkDeliveryEvidence(bytes);
    if (!check.ok) throw new ValidationError(check.message);
    const path = resultReceiptEvidencePath(
      ctx.tenantId,
      id,
      recordId,
      EVIDENCE_EXTENSIONS[check.contentType],
    );
    await putAsoDeliveryEvidence(path, bytes, check.contentType);
    evidence = {
      path,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sizeBytes: bytes.byteLength,
      contentType: check.contentType,
      kind,
    };
  } else if (input.evidenceKind) {
    throw new ValidationError(
      "Tipo de comprovante informado sem arquivo: anexe o comprovante ou deixe o tipo em branco.",
    );
  }
  try {
    return await repo.insertResultReceipt(ctx, id, recordId, input, evidence, new Date());
  } catch (error) {
    if (evidence)
      try {
        await removeDocumentObject(evidence.path);
      } catch {
        // Arquivo órfão sem registro não é servido (o download parte do registro).
      }
    throw error;
  }
}

/** Corrige um registro anterior, com motivo (só inclusão). */
export function voidResultReceipt(
  ctx: TenantContext,
  procedureId: string,
  receiptId: string,
  input: unknown,
) {
  const { reason } = resultReceiptVoidSchema.parse(input);
  return repo.voidResultReceipt(
    ctx,
    procedureUuid(procedureId),
    receiptUuid(receiptId),
    reason,
    randomUUID(),
  );
}

/**
 * PDF do recibo, renderizado do retrato ARQUIVADO (imutável), nunca recomposto dos dados atuais.
 * Só para entrega (`delivered`); confere o SHA-256 arquivado. Assinatura do trabalhador manual.
 */
export async function renderResultReceiptPdf(
  ctx: TenantContext,
  id: string,
): Promise<{ fileName: string; pdf: Buffer }> {
  const row = await repo.getResultReceipt(ctx, receiptUuid(id));
  if (row.kind !== "delivered" || !row.content || !row.contentSha256)
    throw new ValidationError("Só a entrega do resultado tem recibo para imprimir.");
  if (resultReceiptContentHash(row.content as ResultReceiptContent) !== row.contentSha256)
    throw new ValidationError(
      "O conteúdo do recibo não confere com o SHA-256 arquivado. O PDF não foi gerado.",
    );
  const html = buildResultReceiptHtml(row.content as ArchivedResultReceiptContent, {
    contentSha256: row.contentSha256,
    recordedAt: row.recordedAt.toISOString(),
  });
  const pdf = await htmlToPdf(html, "index.html");
  return { fileName: `recibo-resultado-complementar-${row.id.slice(0, 8)}.pdf`, pdf };
}

/** URL assinada curta do comprovante; o caminho sai do registro do tenant, nunca do cliente. */
export async function resultReceiptEvidenceDownload(ctx: TenantContext, id: string) {
  const row = await repo.getResultReceipt(ctx, receiptUuid(id));
  if (!row.evidencePath || !row.evidenceContentType)
    throw new ValidationError("Este registro não tem comprovante anexado.");
  const ext =
    EVIDENCE_EXTENSIONS[row.evidenceContentType as keyof typeof EVIDENCE_EXTENSIONS];
  const url = await getSignedDownloadUrl(row.evidencePath, {
    downloadName: `comprovante-recibo-resultado.${ext}`,
  });
  return {
    url,
    expiresInSeconds: SIGNED_DOWNLOAD_URL_TTL_SECONDS,
    sha256: row.evidenceSha256,
  };
}
