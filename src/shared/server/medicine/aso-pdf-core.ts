import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/aso";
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
    logoDataUrl: await archivedCompanyLogoDataUrl(ctx, content.company?.logo?.path),
    version: doc.version,
    contentSha256: doc.contentSha256,
    generatedAt: doc.generatedAt.toISOString(),
  });
  const pdf = await htmlToPdf(html, "index.html");
  return { fileName: `aso-previa-v${doc.version}.pdf`, pdf };
}
