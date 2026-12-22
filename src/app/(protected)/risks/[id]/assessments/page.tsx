import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { resolvePageParams } from "@/shared/pagination";
import { listRiskAssessmentsAction } from "@/shared/server/actions/pgr/risk-assessments";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import {
  assessmentCriterionLabel,
  riskClassificationLabel,
  type RiskClassification,
} from "@/shared/domains/pgr/risk-assessment";

import { hrefWithParams, ListErrorState } from "../../../_ui/list-error-state";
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
import { StatusBadge } from "../../../_ui/status-badge";
import { PendingValidationControl } from "../../../_ui/pending-validation-control";
import { DeleteAssessment } from "./_components/delete-assessment";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ page?: string; returnTo?: string }>;

function classificationText(result: string | null): string {
  return result ? riskClassificationLabel(result as RiskClassification) : "—";
}

export default async function RiskAssessmentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const { id: riskId } = await params;
  const sp = await searchParams;
  const returnTo = safeReturnTo(sp.returnTo);
  const listHref = withReturnTo(`/risks/${riskId}/assessments`, returnTo);
  const nestedReturnTo = returnTo ? listHref : null;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });

  const riskResult = await getRiskAction(riskId);
  if (!riskResult.ok) notFound();

  const result = await listRiskAssessmentsAction(riskId, { page });
  const { rows, total } = result.ok ? result.data : { rows: [], total: 0 };
  const currentId =
    page === 1 ? (rows.find((row) => !row.pendingValidation)?.id ?? null) : null;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Avaliações de risco"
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
              href={withReturnTo(`/risks/${riskId}/assessments/new`, nestedReturnTo)}
            >
              Nova avaliação
            </PrimaryLink>
          </div>
        }
      />

      {!result.ok ? (
        <ListErrorState
          title="Não foi possível carregar as avaliações"
          description="A leitura falhou; isso não quer dizer que não haja avaliações registradas."
          code={result.error.code}
          retryHref={hrefWithParams(`/risks/${riskId}/assessments`, {
            ...sp,
            returnTo: returnTo ?? undefined,
          })}
        />
      ) : rows.length === 0 ? (
        <EmptyState message="Nenhuma avaliação registrada. Crie a primeira avaliação deste risco." />
      ) : (
        <Table
          headers={[
            "Data",
            "Critério",
            "Prob.",
            "Sev.",
            "Nível",
            "Classificação",
            "Incerteza",
            "",
          ]}
        >
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-white/50">
              <td className="px-4 py-2">
                {row.assessedAt}
                {row.id === currentId ? (
                  <span className="rounded-pill text-text-muted ml-2 bg-white/60 px-2 py-0.5 text-xs font-medium">
                    Vigente
                  </span>
                ) : null}
                {row.pendingValidation ? (
                  <span className="ml-2 inline-flex">
                    <StatusBadge tone="amber">Pendente de validação</StatusBadge>
                  </span>
                ) : null}
              </td>
              <td className="px-4 py-2">{assessmentCriterionLabel(row.criterion)}</td>
              <td className="px-4 py-2">{row.probability}</td>
              <td className="px-4 py-2">{row.severity}</td>
              <td className="px-4 py-2 font-medium">{row.riskLevel}</td>
              <td className="px-4 py-2">{classificationText(row.result)}</td>
              <td className="px-4 py-2">{row.uncertaintyDegree}</td>
              <td className="px-4 py-2">
                <RowActions>
                  <PendingValidationControl
                    kind="assessment"
                    riskId={riskId}
                    id={row.id}
                    pending={row.pendingValidation}
                    placement="row"
                  />
                  <EditRowAction
                    href={withReturnTo(
                      `/risks/${riskId}/assessments/${row.id}/edit`,
                      nestedReturnTo,
                    )}
                  />
                  <DeleteAssessment riskId={riskId} id={row.id} />
                </RowActions>
              </td>
            </tr>
          ))}
        </Table>
      )}

      <Pagination
        basePath={`/risks/${riskId}/assessments`}
        page={page}
        pageSize={pageSize}
        total={total}
        params={{ returnTo: returnTo ?? undefined }}
      />
    </div>
  );
}
