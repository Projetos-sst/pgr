import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { listEsocialEventsForReport } from "@/shared/db/repositories/esocial-events";
import {
  buildEsocialEventsHtml,
  buildOnboardingManualHtml,
  buildOrgSummaryHtml,
  findReportType,
} from "@/shared/domains/platform/reports";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReportUnavailableError } from "@/shared/errors/report-unavailable-error";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { todayInSaoPaulo } from "@/shared/dates";

import { getDashboardSummary } from "./dashboard-core";

export type GeneratedReport = { fileName: string; pdf: Buffer };

/**
 * Gera um relatório em PDF do tenant. HTML montado no servidor (após o gate de
 * tenant) → Gotenberg. Tipo inexistente → NOT_FOUND; tipo ainda não
 * implementado ou serviço ausente → REPORT_UNAVAILABLE (503).
 */
export async function generateReport(
  ctx: TenantContext,
  orgName: string,
  type: string,
): Promise<GeneratedReport> {
  const report = findReportType(type);
  if (!report) throw new NotFoundError();
  if (!report.available) throw new ReportUnavailableError();

  const today = todayInSaoPaulo();

  if (type === "organization-summary") {
    // §17: o mesmo resumo do dashboard da sessão (pendências pelo plano do ator).
    const summary = await getDashboardSummary(ctx);
    const html = buildOrgSummaryHtml(orgName, summary, today);
    return { fileName: `resumo-organizacao-${today}.pdf`, pdf: await htmlToPdf(html) };
  }

  if (type === "esocial-events") {
    const events = await listEsocialEventsForReport(ctx.tenantId);
    const html = buildEsocialEventsHtml(orgName, events, today);
    return { fileName: `eventos-esocial-${today}.pdf`, pdf: await htmlToPdf(html) };
  }

  if (type === "onboarding-manual") {
    const html = buildOnboardingManualHtml(orgName, today);
    return { fileName: `manual-onboarding-${today}.pdf`, pdf: await htmlToPdf(html) };
  }

  throw new ReportUnavailableError();
}
