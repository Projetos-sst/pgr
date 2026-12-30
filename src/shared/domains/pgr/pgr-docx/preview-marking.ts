import type { PgrDocxTemplateData } from "./build-data";

/**
 * Marca da prévia do PGR (D9 da auditoria final): o aviso "PRÉVIA PARA CONFERÊNCIA" saía só no
 * bloco de identificação, e uma página solta da prévia não se distinguia do documento emitido.
 * Como na Medicina, a prévia passa a levar a marca em TODAS as páginas, sem mudar o template
 * (o `templateSha256` das aprovações e emissões já registradas continua o mesmo):
 *
 * - capa: subtítulo do documento (`labels.documentSubtitle`);
 * - demais páginas: título do cabeçalho (`labels.headerTitle` e `labels.inventoryHeaderTitle`) e
 *   rodapé (`emittedAt`, impresso em toda página ao lado de "Emitido em").
 *
 * A marca é aplicada depois dos textos salvos do PGR: não entra no hash dos textos nem no da
 * fonte. Documento emitido (emissão conferida ou versão congelada) não passa por aqui.
 */
export const PGR_PREVIEW_PAGE_MARK = "PRÉVIA PARA CONFERÊNCIA";
export const PGR_PREVIEW_FOOTER_MARK = `${PGR_PREVIEW_PAGE_MARK}, sem valor de emissão`;

export function markPreviewOnEveryPage(data: PgrDocxTemplateData): PgrDocxTemplateData {
  const mark = (value: string) => `${PGR_PREVIEW_PAGE_MARK} · ${value}`;
  return {
    ...data,
    labels: {
      ...data.labels,
      documentSubtitle: mark(data.labels.documentSubtitle),
      headerTitle: mark(data.labels.headerTitle),
      inventoryHeaderTitle: mark(data.labels.inventoryHeaderTitle),
    },
    emittedAt: `${data.emittedAt} · ${PGR_PREVIEW_FOOTER_MARK}`,
  };
}
