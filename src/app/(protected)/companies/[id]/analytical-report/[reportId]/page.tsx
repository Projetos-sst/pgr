import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";
import { getAnalyticalReportViewAction } from "@/shared/server/actions/medicine/analytical-reports";

import { PageHeader } from "../../../../_ui/list";
import { ReportForm } from "../report-form";
import { ReportView } from "../report-view";

export const dynamic = "force-dynamic";

/**
 * Uma versão do relatório analítico (NOB-110, F4): visualização protegida (v2/v3 com aviso de
 * legado), download do PDF e, só na versão mais recente e só para o médico coordenador, a
 * retificação (o servidor confere de novo na escrita).
 */
export default async function AnalyticalReportVersionPage({
  params,
}: {
  params: Promise<{ id: string; reportId: string }>;
}) {
  await requireOfficeStaffPage();
  const { id, reportId } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const view = await getAnalyticalReportViewAction(reportId);
  if (!view.ok) {
    if (view.error.code === "NOT_FOUND" || view.error.code === "VALIDATION") notFound();
    return (
      <div className="flex flex-col gap-3 px-6 py-8">
        <p role="alert">{view.error.message}</p>
      </div>
    );
  }
  if (view.data.report.companyId !== id) notFound();
  const { report } = view.data;
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        title={`Relatório analítico — versão ${report.version}`}
        backHref={`/companies/${id}/analytical-report`}
        description={`${company.data.razaoSocial} · ${report.periodStart} a ${report.periodEnd}. Documento próprio, separado do PCMSO; sem envio ao Ministério da Saúde nem ao eSocial.`}
      />
      <ReportView view={view.data} />
      {view.data.canRevise ? (
        <section
          className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm"
          aria-label="Retificação"
        >
          <h2 className="text-text text-base font-semibold">Retificar esta versão</h2>
          <p className="text-text-subtle text-xs">
            Só o médico coordenador retifica, e só a versão mais recente: a nova versão
            mantém o período e o relatório anterior; esta fica arquivada, com o hash. O
            recorte desta versão é mantido. Alterados e normais só saem se mudarem 0 ou
            pelo menos 3 em relação a cada versão anterior do período (proteção
            estatística).
          </p>
          <ReportForm
            companyId={id}
            suggested={null}
            hasPrevious={Boolean(report.previousReportId)}
            canSimplify={false}
            revisionOf={{ reportId: report.id, version: report.version }}
          />
        </section>
      ) : null}
    </div>
  );
}
