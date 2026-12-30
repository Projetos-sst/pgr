import "server-only";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/aso";
import { asoSigningVersionProblem } from "@/shared/domains/medicine/aso-signed";
import { logTenantEvent } from "@/shared/tenant/audit-log";
import { asoContentHash, type AsoContent } from "@/shared/domains/medicine/aso";
import {
  buildAsoPdfHtml,
  type ArchivedAsoContent,
} from "@/shared/domains/medicine/aso-pdf-template";
import { isTenantCompanyLogoPath } from "@/shared/domains/pgr/company-logo";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { downloadCompanyLogo } from "@/shared/integrations/storage/company-logo-storage";

import { currentAsoComposition } from "./aso-core";

/** Tipo da imagem pelos primeiros bytes; outro formato não é embutido. */
function imageMime(bytes: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes.toString("ascii", 1, 4) === "PNG")
    return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  if (
    bytes.length > 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

/**
 * Logo referenciado na prévia (ASO v4, PCMSO v4) como data URI, lido do storage no momento da impressão. Sem
 * referência, caminho fora do leiaute do upload deste tenant, falha do storage ou formato que não
 * é PNG/JPEG/WebP: o PDF sai sem logo (nunca falha por causa dele). A conferência de integridade
 * do documento é o SHA-256 do conteúdo arquivado, que guarda só o caminho.
 */
export async function archivedCompanyLogoDataUrl(
  ctx: TenantContext,
  path: string | null | undefined,
): Promise<string | null> {
  if (!path || !isTenantCompanyLogoPath(ctx.tenantId, path)) return null;
  try {
    const bytes = await downloadCompanyLogo(path);
    if (!bytes) return null;
    const mime = imageMime(bytes);
    return mime ? `data:${mime};base64,${bytes.toString("base64")}` : null;
  } catch {
    return null;
  }
}

/**
 * PDF da prévia arquivada do ASO (NOB-110): renderizado do conteúdo ARQUIVADO (imutável), nunca
 * recomposto dos dados atuais. Confere que a prévia é do exame da URL e que o conteúdo ainda tem o
 * SHA-256 arquivado. É prévia, não ASO assinado (faixa e marca d'água no documento).
 */
export async function renderAsoPreviewPdf(
  ctx: TenantContext,
  examId: string,
  documentId: string,
): Promise<{ fileName: string; pdf: Buffer }> {
  const doc = await archivedAsoDocument(ctx, examId, documentId);
  const pdf = await renderArchivedAso(ctx, doc, "preview");
  return { fileName: `aso-previa-v${doc.version}.pdf`, pdf };
}

/** Prévia do exame da URL, com o conteúdo ainda íntegro (SHA-256 arquivado). */
async function archivedAsoDocument(
  ctx: TenantContext,
  examId: string,
  documentId: string,
) {
  const exam = requiredUuid("Exame inválido.").parse(examId);
  const id = requiredUuid("Documento inválido.").parse(documentId);
  const doc = await repo.getAsoDocument(ctx, id);
  if (doc.healthExamId !== exam) throw new NotFoundError();
  if (asoContentHash(doc.content as AsoContent) !== doc.contentSha256)
    throw new ValidationError(
      "O conteúdo da prévia não confere com o SHA-256 arquivado. O PDF não foi gerado.",
    );
  return doc;
}

async function renderArchivedAso(
  ctx: TenantContext,
  doc: Awaited<ReturnType<typeof repo.getAsoDocument>>,
  variant: "preview" | "signing",
) {
  const content = doc.content as ArchivedAsoContent;
  const html = buildAsoPdfHtml(content, {
    logoDataUrl: await archivedCompanyLogoDataUrl(ctx, content.company?.logo?.path),
    version: doc.version,
    contentSha256: doc.contentSha256,
    generatedAt: doc.generatedAt.toISOString(),
    variant,
  });
  return htmlToPdf(html, "index.html");
}

/**
 * Versão para assinatura do ASO (NOB-110, P1-01; estado 2 de `ASO_DOCUMENT_STATES`): o MESMO
 * conteúdo arquivado da prévia (mesmo SHA-256 do conteúdo), sem "PRÉVIA — sem validade", com aviso
 * de que só vale depois de assinado. Emitida só para o examinador do exame com identidade
 * verificada e só quando o registro do ASO assinado aceitaria esta versão agora (prévia mais
 * recente e igual à composição atual, sem pendência clínica, com registro clínico do examinador).
 * Nada é gravado e nenhum gate do registro muda: ele confere tudo de novo, com o exame travado.
 * A emissão fica no log de auditoria (sem dado clínico).
 */
export async function renderAsoSigningPdf(
  ctx: TenantContext,
  examId: string,
  documentId: string,
): Promise<{ fileName: string; pdf: Buffer }> {
  const doc = await archivedAsoDocument(ctx, examId, documentId);
  const facts = await repo.loadAsoSigningFacts(ctx, doc.healthExamId);
  // Composição só depois da autorização (quem não pode assinar recebe FORBIDDEN).
  const early = asoSigningVersionProblem({
    ...facts,
    prerequisiteProblem: null,
    document: doc,
    latestVersion: doc.version,
    currentSha256: doc.contentSha256,
  });
  if (early?.kind === "forbidden") throw new ForbiddenError(early.message);
  const composition = await currentAsoComposition(ctx, doc.healthExamId);
  const problem = asoSigningVersionProblem({
    ...facts,
    prerequisiteProblem: composition.prerequisiteProblem,
    document: doc,
    currentSha256: composition.contentSha256,
  });
  if (problem?.kind === "forbidden") throw new ForbiddenError(problem.message);
  if (problem) throw new ValidationError(problem.message);
  const pdf = await renderArchivedAso(ctx, doc, "signing");
  logTenantEvent("info", {
    operation: "medicine.aso.signing_version_issued",
    outcome: "ok",
    orgId: ctx.tenantId,
    userId: ctx.userId,
    reason: `aso_document:${doc.id}:v${doc.version}`,
  });
  return { fileName: `aso-para-assinatura-v${doc.version}.pdf`, pdf };
}
