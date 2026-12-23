import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/pcmso-documents";
import {
  pcmsoContentHash,
  type PcmsoContent,
} from "@/shared/domains/medicine/pcmso-composition";
import {
  buildPcmsoPdfFooterHtml,
  buildPcmsoPdfHeaderHtml,
  buildPcmsoPdfHtml,
  isDefinitivePcmso,
  pcmsoPdfPage,
  pcmsoTocAnchorIds,
  type ArchivedPcmsoContent,
  type PcmsoPdfOptions,
} from "@/shared/domains/medicine/pcmso-pdf-template";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { pdfNamedDestinationPages } from "@/shared/integrations/pdf/named-destinations";

import { archivedCompanyLogoDataUrl } from "./aso-pdf-core";

/**
 * PDF da prévia arquivada do PCMSO (NOB-109): renderizado do conteúdo ARQUIVADO (imutável), nunca
 * recomposto dos dados atuais. Confere que a prévia é da empresa da URL e que o conteúdo ainda tem
 * o SHA-256 arquivado. O logo é lido do storage só na impressão (falhou, sai sem logo). É prévia,
 * não PCMSO assinado (faixa, marca d'água e rodapé). O PCMSO assinado (NOB-166) referencia o hash
 * do CONTEÚDO arquivado, não o hash dos bytes deste PDF.
 */
export async function renderPcmsoPreviewPdf(
  ctx: TenantContext,
  companyId: string,
  documentId: string,
): Promise<{ fileName: string; pdf: Buffer }> {
  const company = requiredUuid("Empresa inválida.").parse(companyId);
  const id = requiredUuid("Documento inválido.").parse(documentId);
  const doc = await repo.getPcmsoDocument(ctx, id);
  if (doc.companyId !== company) throw new NotFoundError();
  if (pcmsoContentHash(doc.content as PcmsoContent) !== doc.contentSha256)
    throw new ValidationError(
      "O conteúdo da prévia não confere com o SHA-256 arquivado. O PDF não foi gerado.",
    );
  const content = doc.content as ArchivedPcmsoContent;
  const options = {
    logoDataUrl: await archivedCompanyLogoDataUrl(ctx, content.company?.logo?.path),
    version: doc.version,
    contentSha256: doc.contentSha256,
    generatedAt: doc.generatedAt.toISOString(),
  };
  const pdf = await renderPcmsoPdf(content, options);
  return { fileName: `pcmso-previa-v${doc.version}.pdf`, pdf };
}

/**
 * HTML → PDF do conteúdo arquivado. v7 (PCMSO definitivo): cabeçalho com identificação curta e
 * paginação, marcadores do PDF e sumário com o número da página de cada seção, lido dos destinos
 * nomeados da primeira passagem (o sumário tem o mesmo tamanho nas duas, então as páginas não
 * mudam). Sem todos os destinos, fica a primeira passagem (sumário sem número, nunca errado).
 * Prévias v1–v6 saem como antes: uma passagem, sem cabeçalho, mesma página.
 */
async function renderPcmsoPdf(content: ArchivedPcmsoContent, options: PcmsoPdfOptions) {
  const convert = (html: string) =>
    htmlToPdf(html, "index.html", {
      headerHtml: buildPcmsoPdfHeaderHtml(content, options) ?? undefined,
      footerHtml: buildPcmsoPdfFooterHtml(content, options),
      page: pcmsoPdfPage(content),
      outline: isDefinitivePcmso(content),
    });
  const first = await convert(buildPcmsoPdfHtml(content, options));
  const ids = pcmsoTocAnchorIds(content);
  if (!ids.length) return first;
  const pages = pdfNamedDestinationPages(first);
  if (!ids.every((id) => pages[id])) return first;
  return convert(buildPcmsoPdfHtml(content, { ...options, tocPages: pages }));
}
