import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { getCompanyById } from "@/shared/db/repositories/companies";
import {
  ACTION_SCHEDULE_PDF_PAGE,
  actionSchedulePdfFileName,
  buildActionSchedulePdfFooterHtml,
  buildActionSchedulePdfHeaderHtml,
  buildActionSchedulePdfHtml,
} from "@/shared/domains/medicine/action-schedule-pdf-template";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";

import { getActionScheduleDocument } from "./pcmso-action-schedule-core";

/**
 * PDF de acompanhamento do cronograma anual (NOB-110, F5b §7.4): mesma visão da tela e do REST
 * (`?asOf=AAAA-MM-DD`), pendências agregadas sem nomes, A4 em paisagem, marca de prévia. Não é
 * arquivado (o registro fica no PCMSO e no relatório analítico). Gotenberg fora → 503.
 */
export async function renderActionSchedulePdf(
  ctx: TenantContext,
  cycleId: string,
  query: unknown = {},
): Promise<{ fileName: string; pdf: Buffer }> {
  const doc = await getActionScheduleDocument(ctx, cycleId, query);
  const company = await getCompanyById(ctx.tenantId, doc.companyId);
  if (!company) throw new NotFoundError();
  const input = {
    view: doc.view,
    company: {
      razaoSocial: company.razaoSocial,
      cnpj: company.cnpj,
      registrationType: company.registrationType,
      caepf: company.caepf,
    },
    generatedOn: todayInSaoPaulo(),
    pending: doc.pending,
  };
  const pdf = await htmlToPdf(buildActionSchedulePdfHtml(input), "index.html", {
    headerHtml: buildActionSchedulePdfHeaderHtml(input),
    footerHtml: buildActionSchedulePdfFooterHtml(),
    page: ACTION_SCHEDULE_PDF_PAGE,
    outline: true,
  });
  return { fileName: actionSchedulePdfFileName(doc.view), pdf };
}
