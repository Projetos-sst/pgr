import "server-only";

import { createHash, randomUUID } from "node:crypto";

import {
  COMPANY_REGISTRATION_TYPE_LABELS,
  formatCompanyRegistration,
} from "@/shared/domains/pgr/company-registration";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/aso";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  asoSignedInputSchema,
  checkSignedPdf,
  currentSignedAso,
  signedAsoOutdated,
  signedOnProblem,
} from "@/shared/domains/medicine/aso-signed";
import { ASO_CONTENT_SCHEMA_VERSION } from "@/shared/domains/medicine/aso";
import {
  clinicalDivergences,
  externalAsoDivergences,
  externalAsoModalityProblem,
  externalAsoOutdated,
  externalAsoRefusalMessage,
  externalAsoWarnings,
  docSpecificAptitudesFromForm,
  externalConferenceInputSchema,
  externalReleaseInputSchema,
  externalReleaseRecordSchema,
  maskCpf,
  registrationDivergences,
  type ExternalAsoDocFacts,
  type ExternalAsoExamFacts,
  type ExternalConferenceExamView,
} from "@/shared/domains/medicine/aso-external-conference";
import {
  EXAM_APTITUDE_LABELS,
  EXAM_TYPE_LABELS,
} from "@/shared/domains/pgr/health-exams";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import {
  getSignedDownloadUrl,
  putSignedAsoObject,
  removeDocumentObject,
  SIGNED_DOWNLOAD_URL_TTL_SECONDS,
  signedAsoPath,
} from "@/shared/integrations/storage/documents-storage";
import { logTenantEvent, safeErrorMessage } from "@/shared/tenant/audit-log";

import { currentAsoComposition, externalAsoPrerequisites } from "./aso-core";

const examUuid = (id: string) => requiredUuid("Exame inválido.").parse(id);

/** Campos do formulário multipart (o arquivo vem à parte). */
export function signedAsoFields(form: FormData) {
  const text = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" ? value : "";
  };
  return {
    origin: text("origin"),
    previewDocumentId: text("previewDocumentId"),
    signatureMethod: text("signatureMethod"),
    verificationReference: text("verificationReference"),
    signerName: text("signerName"),
    signerRegistration: text("signerRegistration"),
    signerUf: text("signerUf"),
    conclusion: text("conclusion"),
    signedOn: text("signedOn"),
    replacesId: text("replacesId"),
    replaceReason: text("replaceReason"),
    // Fluxo B (NOB-163, P4): os 6 campos como impressos no documento externo.
    docWorkerName: text("docWorkerName"),
    docWorkerCpf: text("docWorkerCpf"),
    docCompanyCnpj: text("docCompanyCnpj"),
    docExamType: text("docExamType"),
    docExamDate: text("docExamDate"),
    // Fluxo B (NOB-110, NR-7 7.5.19.2): `docAptitude_<atividade>` = fit/unfit, como impresso.
    docSpecificAptitudes: docSpecificAptitudesFromForm(text),
  };
}

/**
 * Registra o ASO assinado (NOB-163). Ordem: valida os campos e o PDF, calcula o SHA-256 no servidor,
 * grava o arquivo no caminho do tenant da sessão e registra; se o registro falhar, o arquivo é
 * removido (compensação). O sistema não assina: guarda o documento, o método e a conferência.
 */
export async function registerSignedAso(
  ctx: TenantContext,
  examId: string,
  fields: unknown,
  file: File | null,
) {
  const id = examUuid(examId);
  const input = asoSignedInputSchema.parse(fields);
  if (!file) throw new ValidationError("Envie o PDF assinado.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkSignedPdf(bytes);
  if (!check.ok) throw new ValidationError(check.message);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const recordId = randomUUID();
  const storagePath = signedAsoPath(ctx.tenantId, id, recordId);
  const today = todayInSaoPaulo();

  // Fluxo A: a prévia assinada precisa ser a mais recente e ainda a composição atual do exame.
  // A conferência roda no registro, com o exame travado e DEPOIS da autorização do examinador
  // (quem não pode registrar recebe FORBIDDEN, não um erro de validação); se falhar, o arquivo
  // enviado é removido pela compensação abaixo. NOB-110 (auditoria C-01): o carimbo dos fatos é
  // lido ANTES da composição; o registro o relê com o escopo travado e recusa se o exame mudou
  // entre esta leitura e a gravação (inclusive durante o envio do arquivo).
  const factsStamp =
    input.origin === "examiner" ? await repo.loadAsoRegistrationStamp(ctx, id) : null;
  const composition =
    input.origin === "examiner" ? await currentAsoComposition(ctx, id) : null;
  // Fluxo B (NOB-163, P4): falha antecipada, antes do upload, para exame clínico remoto ou sem
  // modalidade e para complementar previsto não registrado ou com resultado pendente (P3). O
  // repositório refaz tudo (modalidade, campos, conclusão e complementares) com o exame travado; é
  // essa releitura que vai para o instantâneo.
  const external =
    input.origin === "external_clinic" ? await externalAsoPrerequisites(ctx, id) : null;
  const modalityProblem = external ? externalAsoModalityProblem(external.modality) : null;
  if (modalityProblem) throw new ValidationError(modalityProblem);
  if (
    external?.pendingComplementary.length ||
    external?.requiredSpecificActivities.length ||
    external?.specificActivitiesUnresolved ||
    (external && input.docSpecificAptitudes?.length)
  ) {
    const pending = registrationDivergences(
      externalAsoDivergences(
        {
          workerName: input.docWorkerName!,
          workerCpf: input.docWorkerCpf!,
          companyCnpj: input.docCompanyCnpj!,
          examType: input.docExamType!,
          examDate: input.docExamDate!,
          signerName: input.signerName,
          signerRegistration: input.signerRegistration,
          signerUf: input.signerUf,
          conclusion: input.conclusion,
          specificAptitudes: input.docSpecificAptitudes ?? [],
        },
        {
          ...(await repo.loadExternalExamFacts(ctx, id)),
          pendingComplementary: external.pendingComplementary,
          requiredSpecificActivities: external.requiredSpecificActivities,
          specificActivitiesUnresolved: external.specificActivitiesUnresolved,
        },
      ),
    );
    if (pending.length) throw new ValidationError(externalAsoRefusalMessage(pending));
  }

  // O envio fica FORA da transação (sem segurar a trava do exame durante o upload). Recusado o
  // registro, o objeto enviado é removido (compensação).
  await putSignedAsoObject(storagePath, bytes);
  try {
    return await repo.insertSignedAso(
      ctx,
      id,
      input,
      { id: recordId, storagePath, sha256, sizeBytes: bytes.byteLength },
      (performedAt) => signedOnProblem(input.signedOn, performedAt, today),
      composition && factsStamp !== null
        ? {
            previewSha256: composition.contentSha256,
            // NOB-110: ASO pendente (complementar previsto ou com resultado pendente, exame
            // clínico não presencial) não é assinado.
            prerequisiteProblem: composition.prerequisiteProblem,
            factsStamp,
          }
        : null,
    );
  } catch (error) {
    await compensateSignedAsoUpload(ctx, storagePath);
    throw error;
  }
}

/**
 * Remove o PDF enviado de um registro recusado. Falhou a remoção: o arquivo fica órfão, sem
 * registro (não é servido: o download parte do registro), e o fato vai para o log — só operação,
 * tenant, usuário e erro técnico, nunca dado clínico. O erro original do registro segue.
 */
async function compensateSignedAsoUpload(ctx: TenantContext, storagePath: string) {
  try {
    await removeDocumentObject(storagePath);
  } catch (error) {
    logTenantEvent("error", {
      operation: "medicine.aso_signed.upload_compensation",
      outcome: "rejected",
      orgId: ctx.tenantId,
      userId: ctx.userId,
      reason: "storage_remove_failed",
      error: safeErrorMessage(error),
    });
  }
}

/**
 * ASOs assinados do exame. O vigente leva `outdated` (MED-11) quando o exame mudou de fato depois
 * da assinatura (regra em `signedAsoOutdated`) e `outdatedComparable: false` quando a comparação
 * não é possível agora (conferência com bloqueio). Só avisa: a edição do exame segue livre, e a
 * correção é a substituição a partir de nova prévia. Nada é lido do storage aqui.
 */
export async function listSignedAsos(ctx: TenantContext, examId: string) {
  const id = examUuid(examId);
  const items = await repo.listSignedAsos(ctx, id);
  const current = currentSignedAso(items);
  if (!current) return items;
  // Fluxo B conferido (NOB-163, P4): refaz a conferência de 6 campos com os dados de hoje.
  if (current.origin === "external_clinic" && current.docFacts) {
    const [row, examNow] = await Promise.all([
      repo.getSignedAso(ctx, current.id),
      repo.loadExternalExamFacts(ctx, id),
    ]);
    const outdated = externalAsoOutdated(
      {
        workerName: row.docWorkerName!,
        workerCpf: row.docWorkerCpf!,
        companyCnpj: row.docCompanyCnpj!,
        examType: row.docExamType as ExternalAsoExamFacts["examType"],
        examDate: row.docExamDate!,
        signerName: row.signerName,
        signerRegistration: row.signerRegistration,
        signerUf: row.signerUf,
        conclusion: row.conclusion,
        specificAptitudes:
          (row.docSpecificAptitudes as ExternalAsoDocFacts["specificAptitudes"]) ?? null,
      },
      current.clinicalPendencies,
      examNow,
    );
    return items.map((item) =>
      item.id === current.id ? { ...item, outdated, outdatedComparable: true } : item,
    );
  }
  const composition = await currentAsoComposition(ctx, id);
  const signedPreview = current.previewDocumentId
    ? await repo
        .getAsoDocument(ctx, current.previewDocumentId)
        .catch((error: unknown) => {
          if (error instanceof NotFoundError) return null;
          throw error;
        })
    : null;
  const { outdated, comparable, reason } = signedAsoOutdated(current, {
    preview:
      signedPreview && signedPreview.healthExamId === id
        ? { sha256: signedPreview.contentSha256, content: signedPreview.content }
        : null,
    current:
      composition.content && composition.contentSha256
        ? {
            sha256: composition.contentSha256,
            content: composition.content,
            schemaVersion: ASO_CONTENT_SCHEMA_VERSION,
          }
        : null,
    conclusion: composition.conclusion,
    specificAptitudes: composition.specificAptitudes,
  });
  return items.map((item) =>
    item.id === current.id
      ? {
          ...item,
          outdated,
          outdatedComparable: comparable,
          ...(reason ? { notComparableReason: reason } : {}),
        }
      : item,
  );
}

/** URL assinada curta para baixar o PDF; o caminho sai do registro do tenant, nunca do cliente. */
export async function signedAsoDownload(ctx: TenantContext, id: string) {
  const row = await repo.getSignedAso(ctx, requiredUuid("Documento inválido.").parse(id));
  const url = await getSignedDownloadUrl(row.storagePath, {
    downloadName: `aso-assinado-${row.signedOn}.pdf`,
  });
  return {
    url,
    expiresInSeconds: SIGNED_DOWNLOAD_URL_TTL_SECONDS,
    sha256: row.fileSha256,
  };
}

// ── Conferência de 6 campos e liberação clínica do ASO externo (NOB-163, P4) ─

/** Dados do exame para comparar lado a lado com o documento (CPF mascarado; nada clínico além da aptidão). */
function examFactsView(facts: ExternalAsoExamFacts): ExternalConferenceExamView {
  return {
    workerName: facts.workerName,
    workerCpfMasked: maskCpf(facts.workerCpf),
    // NOB-110 (F6c1): a inscrição escolhida (CNPJ com máscara; CAEPF só com os dígitos).
    companyCnpj: facts.companyCnpj
      ? formatCompanyRegistration(
          facts.companyRegistrationType ?? "cnpj",
          facts.companyCnpj,
        )
      : null,
    companyRegistrationLabel:
      COMPANY_REGISTRATION_TYPE_LABELS[facts.companyRegistrationType ?? "cnpj"],
    examType: facts.examType,
    examTypeLabel: EXAM_TYPE_LABELS[facts.examType],
    examDate: facts.performedAt,
    aptitude: facts.aptitude,
    aptitudeLabel: EXAM_APTITUDE_LABELS[facts.aptitude],
    examiner: facts.examiner
      ? { name: facts.examiner.name, crm: facts.examiner.crm, uf: facts.examiner.uf }
      : null,
  };
}

/** Dados do exame para o formulário do fluxo B (só para comparação; não preenchem o documento). */
export async function externalConferenceExam(ctx: TenantContext, examId: string) {
  return examFactsView(await repo.loadExternalExamFacts(ctx, examUuid(examId)));
}

/**
 * Conferência prévia (sem gravar) do ASO externo: devolve as divergências dos 6 campos (inclusive
 * a conclusão), os complementares previstos pendentes (bloqueio) e a pendência clínica
 * (complementar alterado ou sem interpretação), para a equipe corrigir antes de enviar. O registro
 * confere de novo com o exame travado. A pendência clínica vale também quando o signatário é o
 * coordenador em vigor: a avaliação dele é registrada depois, pela conta dele.
 */
export async function previewExternalConference(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const doc = externalConferenceInputSchema.parse(input);
  const id = examUuid(examId);
  const [facts, prerequisites] = await Promise.all([
    repo.loadExternalExamFacts(ctx, id),
    externalAsoPrerequisites(ctx, id),
  ]);
  const docFacts = {
    workerName: doc.docWorkerName!,
    workerCpf: doc.docWorkerCpf!,
    companyCnpj: doc.docCompanyCnpj!,
    examType: doc.docExamType!,
    examDate: doc.docExamDate!,
    signerName: doc.signerName,
    signerRegistration: doc.signerRegistration,
    signerUf: doc.signerUf,
    conclusion: doc.conclusion,
    specificAptitudes: doc.docSpecificAptitudes,
  };
  const divergences = externalAsoDivergences(docFacts, {
    ...facts,
    pendingComplementary: prerequisites.pendingComplementary,
    alteredComplementary: prerequisites.alteredComplementary,
    requiredSpecificActivities: prerequisites.requiredSpecificActivities,
    specificActivitiesUnresolved: prerequisites.specificActivitiesUnresolved,
  });
  const registration = registrationDivergences(divergences);
  const clinical = clinicalDivergences(divergences);
  // Modalidade remota ou ausente: recusa não liberável (independe do documento).
  const modalityProblem = externalAsoModalityProblem(prerequisites.modality);
  const canRegister = registration.length === 0 && !modalityProblem;
  return {
    divergences,
    warnings: externalAsoWarnings(docFacts, facts),
    modalityProblem,
    canRegister,
    clinicalReleaseRequired: canRegister && clinical.length > 0,
    exam: examFactsView(facts),
  };
}

const signedUuid = (id: string) => requiredUuid("Documento inválido.").parse(id);

export function listExternalReleases(
  ctx: TenantContext,
  examId: string,
  signedId: string,
) {
  return repo.listExternalReleases(ctx, examUuid(examId), signedUuid(signedId));
}

/** Liberação clínica pelo coordenador do PCMSO em vigor; a conclusão continua do examinador. */
export function recordExternalRelease(
  ctx: TenantContext,
  examId: string,
  signedId: string,
  input: unknown,
) {
  const { justification, reviewedFingerprint } = externalReleaseRecordSchema.parse(input);
  return repo.insertExternalRelease(
    ctx,
    examUuid(examId),
    signedUuid(signedId),
    justification,
    reviewedFingerprint,
  );
}

export function revokeExternalRelease(
  ctx: TenantContext,
  examId: string,
  signedId: string,
  releaseId: string,
  input: unknown,
) {
  const { justification } = externalReleaseInputSchema.parse(input);
  return repo.revokeExternalRelease(
    ctx,
    examUuid(examId),
    signedUuid(signedId),
    requiredUuid("Liberação inválida.").parse(releaseId),
    justification,
  );
}

/** A conta da sessão é o coordenador em vigor que pode liberar? Só orienta a UI; o servidor confere. */
export function canReleaseExternalAso(ctx: TenantContext, examId: string) {
  return repo.canReleaseExternalAso(ctx, examUuid(examId));
}
