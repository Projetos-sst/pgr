import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatCivilDate } from "@/shared/dates";
import { resolvePageParams } from "@/shared/pagination";
import { listControlMeasuresAction } from "@/shared/server/actions/pgr/control-measures";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getCurrentRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import {
  controlLevelLabel,
  controlMeasureSummary,
  deriveMeasureState,
} from "@/shared/domains/pgr/control-measure";

import { ListErrorState } from "../../../_ui/list-error-state";
import {
  EmptyState,
  PageHeader,
  Pagination,
  PrimaryLink,
  Table,
} from "../../../_ui/list";
import { returnLabel, withReturnTo } from "../../../_ui/return-to";
import { EditRowAction, RowActions } from "../../../_ui/row-actions";
import { safeReturnTo } from "../../../_ui/safe-return-to";
import { DeleteControlMeasure } from "./_components/delete-control-measure";
import { MeasureStateBadge } from "./_components/measure-state-badge";
import { MeasureStatusBadge } from "./_components/measure-status-badge";
import { RiskContext } from "./_components/risk-context";
import { SuggestMeasuresSection } from "./_components/suggest-measures-section";

export const dynamic = "force-dynamic";

/** Data local do negócio (America/Sao_Paulo) em AAAA-MM-DD, para o estado derivado. */
function todaySaoPaulo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  );
}

export default async function ControlMeasuresPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string; returnTo?: string }>;
}) {
  await requireOfficeStaffPage();
  const [{ id: riskId }, sp] = await Promise.all([params, searchParams]);
  const returnTo = safeReturnTo(sp.returnTo);
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const listPath = `/risks/${riskId}/control-measures`;
  const listHref = withReturnTo(listPath, returnTo);
  const nestedReturnTo = returnTo
    ? withReturnTo(page > 1 ? `${listPath}?page=${page}` : listPath, returnTo)
    : null;

  const riskResult = await getRiskAction(riskId);
  if (!riskResult.ok) notFound();

  const assessmentResult = await getCurrentRiskAssessmentAction(riskId);
  const currentAssessment = assessmentResult.ok ? assessmentResult.data : null;

  const listResult = await listControlMeasuresAction(riskId, { page });
  const { rows, total } = listResult.ok ? listResult.data : { rows: [], total: 0 };
  const today = todaySaoPaulo();

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Medidas de controle"
        description={riskResult.data.description}
        action={
          <div className="flex shrink-0 gap-2">
            <Link
              href={returnTo ?? `/risks/${riskId}`}
              className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors"
            >
              {returnLabel(returnTo, "Voltar ao risco")}
            </Link>
            <PrimaryLink
              href={withReturnTo(`/risks/${riskId}/control-measures/new`, nestedReturnTo)}
            >
              Nova medida
            </PrimaryLink>
          </div>
        }
      />

      <RiskContext
        risk={riskResult.data}
        assessment={currentAssessment}
        assessmentFailed={!assessmentResult.ok}
        retryHref={listHref}
      />

      <SuggestMeasuresSection riskId={riskId} />

      {!listResult.ok ? (
        <ListErrorState
          title="Não foi possível carregar as medidas de controle"
          description="A leitura falhou; isso não quer dizer que não haja medidas registradas."
          code={listResult.error.code}
          retryHref={listHref}
        />
      ) : rows.length === 0 ? (
        <EmptyState message="Nenhuma medida de controle registrada. Crie a primeira medida de controle." />
      ) : (
        <Table
          headers={[
            "Nível NR-01",
            "Ação (o quê)",
            "Estado",
            "Status",
            "Responsável",
            "Prazo",
            "",
          ]}
        >
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-white/50">
              <td className="px-4 py-2 font-medium lg:px-6">
                {controlLevelLabel(row.controlLevel)}
              </td>
              <td className="px-4 py-2 lg:px-6">{controlMeasureSummary(row)}</td>
              <td className="px-4 py-2 lg:px-6">
                <MeasureStateBadge state={deriveMeasureState(row, today)} />
              </td>
              <td className="px-4 py-2 lg:px-6">
                <MeasureStatusBadge status={row.status} />
              </td>
              <td className="px-4 py-2 lg:px-6">{row.actionResponsible ?? "—"}</td>
              <td className="px-4 py-2 whitespace-nowrap tabular-nums lg:px-6">
                {formatCivilDate(row.actionDeadline, "br")}
              </td>
              <td className="px-4 py-2 lg:px-6">
                <RowActions>
                  <EditRowAction
                    href={withReturnTo(
                      `/risks/${riskId}/control-measures/${row.id}/edit`,
                      nestedReturnTo,
                    )}
                  />
                  <DeleteControlMeasure
                    riskId={riskId}
                    id={row.id}
                    summary={`${controlLevelLabel(row.controlLevel)}: ${controlMeasureSummary(row)}`}
                  />
                </RowActions>
              </td>
            </tr>
          ))}
        </Table>
      )}

      <Pagination
        basePath={`/risks/${riskId}/control-measures`}
        page={page}
        pageSize={pageSize}
        total={total}
        params={{ returnTo: returnTo ?? undefined }}
      />
    </div>
  );
}
