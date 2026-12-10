import "server-only";

import { createHash } from "node:crypto";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/aso";
import { asoContentHash, type AsoContent } from "@/shared/domains/medicine/aso";
import {
  buildAsoPdfHtml,
  type ArchivedAsoContent,
} from "@/shared/domains/medicine/aso-pdf-template";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { downloadCompanyLogo } from "@/shared/integrations/storage/company-logo-storage";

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
 * Logo arquivado na prévia (v4) como data URI, só se os bytes lidos agora tiverem o SHA-256
 * arquivado. Sem referência, sem hash, outro tenant, falha do storage ou hash diferente: o PDF sai
 * sem logo (nunca falha por causa dele).
 */
async function archivedLogo(
  ctx: TenantContext,
  content: ArchivedAsoContent,
): Promise<string | null> {
  const logo = content.company?.logo;
  if (!logo?.path || !logo.sha256 || !logo.path.startsWith(`${ctx.tenantId}/`))
    return null;
  try {
    const bytes = await downloadCompanyLogo(logo.path);
    if (!bytes) return null;
    if (createHash("sha256").update(bytes).digest("hex") !== logo.sha256) return null;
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
  const exam = requiredUuid("Exame inválido.").parse(examId);
  const id = requiredUuid("Documento inválido.").parse(documentId);
  const doc = await repo.getAsoDocument(ctx, id);
  if (doc.healthExamId !== exam) throw new NotFoundError();
  if (asoContentHash(doc.content as AsoContent) !== doc.contentSha256)
    throw new ValidationError(
      "O conteúdo da prévia não confere com o SHA-256 arquivado. O PDF não foi gerado.",
    );
  const content = doc.content as ArchivedAsoContent;
  const html = buildAsoPdfHtml(content, {
    logoDataUrl: await archivedLogo(ctx, content),
    version: doc.version,
    contentSha256: doc.contentSha256,
    generatedAt: doc.generatedAt.toISOString(),
  });
  const pdf = await htmlToPdf(html, "index.html");
  return { fileName: `aso-previa-v${doc.version}.pdf`, pdf };
}
