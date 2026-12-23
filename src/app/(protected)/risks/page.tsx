import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { createInArea, noWriteAccessHint } from "@/shared/domains/platform/capabilities";
import { canPerform } from "@/shared/server/platform/capabilities";
import { resolvePageParams } from "@/shared/pagination";
import { listRisksAction } from "@/shared/server/actions/pgr/risks";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { riskAgentTypeLabel, exposureTimeLabel } from "@/shared/domains/pgr/risks";

import { hrefWithParams, ListErrorState } from "../_ui/list-error-state";
import {
  EmptyState,
  EmptyStateLink,
  PageHeader,
  Pagination,
  PrimaryLink,
  Table,
} from "../_ui/list";
import { ChecklistRowAction, EditRowAction, RowActions } from "../_ui/row-actions";
import { RiskFilters } from "./_components/risk-filters";
import { DeleteRisk } from "./_components/delete-risk";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  page?: string;
  companyId?: string;
  workUnitId?: string;
  gesId?: string;
}>;

// CTAs de criação só para quem escreve na Segurança do Trabalho (§10).
const WRITE = createInArea("safety");

export default async function RisksPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const ctx = await requireOfficeStaffPage();
  const canCreate = await canPerform(ctx, WRITE);
  const sp = await searchParams;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const [result, companyOptions] = await Promise.all([
    listRisksAction({
      companyId: sp.companyId,
      workUnitId: sp.workUnitId,
      gesId: sp.gesId,
      page,
    }),
    listCompanyOptionsAction(),
  ]);
  const { rows, total } = result.ok ? result.data : { rows: [], total: 0 };
  const companies = companyOptions.ok ? companyOptions.data : [];

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Riscos"
        description="Inventário de riscos por Grupo de Exposição Similar (NR-01/GRO)."
        action={
          canCreate ? <PrimaryLink href="/risks/new">Novo risco</PrimaryLink> : undefined
        }
      />

      <RiskFilters
        companies={companies}
        companyId={sp.companyId}
        workUnitId={sp.workUnitId}
        gesId={sp.gesId}
      />

      {!result.ok ? (
        <ListErrorState
          title="Não foi possível carregar os riscos"
          description="A leitura falhou; isso não quer dizer que não haja riscos cadastrados."
          code={result.error.code}
          retryHref={hrefWithParams("/risks", sp)}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          message={
            canCreate
              ? "Nenhum risco encontrado. Cadastre o primeiro risco de um GES."
              : `Nenhum risco encontrado. ${noWriteAccessHint(WRITE)}`
          }
          action={
            canCreate ? (
              <EmptyStateLink href="/risks/new">Novo risco</EmptyStateLink>
            ) : undefined
          }
        />
      ) : (
        <Table
          headers={["Grupo do agente", "Descrição", "Tempo de exposição", "GES", ""]}
        >
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-white/50">
              <td className="px-4 py-2">
                <Link href={`/risks/${row.id}`} className="font-medium hover:underline">
                  {riskAgentTypeLabel(row.agentType)}
                </Link>
              </td>
              <td className="px-4 py-2">{row.description}</td>
              <td className="px-4 py-2">
                {row.exposureTime ? exposureTimeLabel(row.exposureTime) : "—"}
              </td>
              <td className="px-4 py-2">{row.gesName}</td>
              <td className="px-4 py-2">
                <RowActions>
                  {/* G-16: medidas a 2 cliques da lista (antes: detalhe → medidas). */}
                  <ChecklistRowAction
                    href={`/risks/${row.id}/control-measures`}
                    label="Medidas de controle"
                  />
                  <EditRowAction href={`/risks/${row.id}/edit`} />
                  <DeleteRisk id={row.id} />
                </RowActions>
              </td>
            </tr>
          ))}
        </Table>
      )}

      <Pagination
        basePath="/risks"
        page={page}
        pageSize={pageSize}
        total={total}
        params={{
          companyId: sp.companyId,
          workUnitId: sp.workUnitId,
          gesId: sp.gesId,
        }}
      />
    </div>
  );
}
