import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/pcmso-analytical-reports";
import { analyticalReportHash } from "@/shared/domains/medicine/analytical-report";
import {
  ANALYTICAL_REPORT_PDF_PAGE,
  buildAnalyticalReportPdfFooterHtml,
  buildAnalyticalReportPdfHeaderHtml,
  buildAnalyticalReportPdfHtml,
  type AnalyticalReportPdfOptions,
} from "@/shared/domains/medicine/analytical-report-pdf-template";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { ValidationError } from "@/shared/errors/validation-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";

import { getReportView } from "./analytical-report-core";

/** HTML → PDF (Gotenberg); fora do ar → ReportUnavailableError (503). */
export function renderAnalyticalReportPdfFromView(
  content: unknown,
  options: AnalyticalReportPdfOptions,
): Promise<Buffer> {
  return htmlToPdf(buildAnalyticalReportPdfHtml(content, options), "index.html", {
    headerHtml: buildAnalyticalReportPdfHeaderHtml(content, options),
    footerHtml: buildAnalyticalReportPdfFooterHtml(options),
    page: ANALYTICAL_REPORT_PDF_PAGE,
    outline: true,
  });
}

/**
 * PDF de uma versão do relatório analítico (NOB-110, F4): confere que o conteúdo ARQUIVADO ainda
 * tem o SHA-256 gravado (senão 422, nada é gerado) e imprime a visualização protegida (v2/v3 com a
 * proteção atual e aviso). Prévia sem assinatura digital (D13).
 */
export async function renderAnalyticalReportPdf(
  ctx: TenantContext,
  reportId: string,
): Promise<{ fileName: string; pdf: Buffer }> {
  const id = requiredUuid("Relatório inválido.").parse(reportId);
  const archived = await repo.getAnalyticalReport(ctx, id);
  if (analyticalReportHash(archived.content) !== archived.contentSha256)
    throw new ValidationError(
      "O conteúdo do relatório não confere com o SHA-256 arquivado. O PDF não foi gerado.",
    );
  const view = await getReportView(ctx, id);
  const pdf = await renderAnalyticalReportPdfFromView(view.content, {
    version: view.report.version,
    contentSha256: view.report.contentSha256,
    generatedAt: view.report.generatedAt.toISOString(),
    legacyNotice: view.legacyNotice,
    finalizedAt: view.finalizedAt,
    supersededBy: view.supersededBy,
  });
  return { fileName: `relatorio-analitico-v${view.report.version}.pdf`, pdf };
}
