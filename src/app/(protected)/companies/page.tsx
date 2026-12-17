import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  formatCnpj,
  COMPANY_STATUS_LABELS,
  COMPANY_STATUS_TONE,
} from "@/shared/domains/pgr/companies";
import { resolvePageParams } from "@/shared/pagination";
import Link from "next/link";
import { listCompaniesAction } from "@/shared/server/actions/pgr/companies";
import { listAccessScopesAction } from "@/shared/server/actions/platform/access-scopes";
import { isScopeRestricted } from "@/shared/domains/platform/access-scopes";

import {
  AvatarBadge,
  Cell,
  DataGrid,
  EditIconLink,
  GridHeader,
  GridRow,
  ListCard,
  ListFooter,
  ListToolbar,
  RowActions,
  StatusBadge,
  ToolbarButton,
  ToolbarSearch,
  ToolbarSelect,
} from "../_ui/data-list";
import { EmptyState, EmptyStateLink, PageHeader } from "../_ui/list";
import { OnboardingTip } from "../_components/onboarding-tip";
import { CompanyIcon } from "./_components/company-icon";
import { DeleteCompany } from "./_components/delete-company";
import { CompanyServicesSummary } from "./_components/service-status";

export const dynamic = "force-dynamic";

const TEMPLATE = "2.2fr 1.4fr 1.3fr 0.9fr 0.7fr 100px 84px";

// UFs brasileiras — opções do filtro "Todos os Estados" (#188).
const UF_OPTIONS = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
].map((uf) => ({ value: uf, label: uf }));

type SearchParams = Promise<{
  search?: string;
  state?: string;
  page?: string;
  onboarding?: string;
}>;

/**
 * "Nova Empresa" só para quem pode criar (F8 · P10, P2-4). O colaborador com escopo
 * restrito não cria empresa: a policy restritiva `companies_actor_scope` barra o INSERT
 * fora do escopo dele. Mesmo critério da Trilha (`isScopeRestricted`). O owner nunca é
 * restrito e não consulta nada; se a leitura do escopo falhar, não oferece o botão.
 */
async function canCreateCompany(ctx: { role: string; userId: string }): Promise<boolean> {
  if (ctx.role === "owner") return true;
  const scopes = await listAccessScopesAction(ctx.userId);
  return scopes.ok && !isScopeRestricted(ctx.role, scopes.data.length);
}

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const ctx = await requireOfficeStaffPage();
  const sp = await searchParams;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const result = await listCompaniesAction({
    search: sp.search,
    state: sp.state,
    page,
  });
  const canCreate = await canCreateCompany(ctx);
  // Falha de consulta nunca vira "nenhuma empresa" nem "sem serviços" (NOB-170).
  const { rows, total } = result.ok ? result.data : { rows: [], total: 0 };

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      <PageHeader
        icon={<CompanyIcon />}
        title="Empresas"
        description={
          result.ok
            ? `Empresas-cliente do escritório — ${total} cadastrada(s)`
            : "Empresas-cliente do escritório — total: —"
        }
      />
      <OnboardingTip stepKey="service_enabled" show={sp.onboarding === "1"} />

      <ListCard>
        <ListToolbar>
          <ToolbarSearch
            basePath="/companies"
            placeholder="Buscar por razão social ou CNPJ…"
            defaultValue={sp.search}
            hidden={{ state: sp.state }}
          />
          <ToolbarSelect
            basePath="/companies"
            name="state"
            defaultValue={sp.state}
            options={UF_OPTIONS}
            emptyLabel="Todos os Estados"
            hidden={{ search: sp.search }}
          />
          {canCreate ? (
            <ToolbarButton href="/companies/new">Nova Empresa</ToolbarButton>
          ) : null}
        </ListToolbar>

        {!result.ok ? (
          <div className="p-6">
            <p
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
            >
              Não foi possível carregar as empresas.{" "}
              <Link href="/companies" className="font-semibold underline">
                Tentar novamente
              </Link>
            </p>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              message={
                sp.search || sp.state
                  ? "Nenhuma empresa encontrada para os filtros."
                  : "Nenhuma empresa cadastrada."
              }
              action={
                canCreate ? (
                  <EmptyStateLink href="/companies/new">Nova Empresa</EmptyStateLink>
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            <DataGrid minWidth={960}>
              <GridHeader
                template={TEMPLATE}
                columns={[
                  { header: "Razão Social" },
                  { header: "CNPJ" },
                  { header: "Cidade / UF" },
                  { header: "Funcion." },
                  { header: "GES" },
                  { header: "Status" },
                  { header: "Opções", align: "right" },
                ]}
              />
              {rows.map((row, i) => (
                <GridRow key={row.id} template={TEMPLATE} striped={i % 2 === 1}>
                  <Cell>
                    <span className="flex items-center gap-3">
                      <AvatarBadge name={row.razaoSocial} />
                      <span className="flex flex-col">
                        {/* O nome abre o hub da empresa (F8 · P5, D-6); editar é ação da linha. */}
                        <Link
                          href={`/companies/${row.id}`}
                          className="text-text hover:text-primary font-semibold underline-offset-2 hover:underline"
                        >
                          {row.razaoSocial}
                        </Link>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5">
                          <CompanyServicesSummary
                            pgrEnabled={row.pgrEnabled}
                            medicineEnabled={row.medicineEnabled}
                          />
                          <Link
                            href={`/companies/${row.id}/services`}
                            className="text-primary text-xs font-semibold"
                          >
                            Gerenciar serviços
                          </Link>
                        </span>
                      </span>
                    </span>
                  </Cell>
                  <Cell className="text-text-muted">
                    {row.registrationType === "caepf"
                      ? `CAEPF ${row.caepf ?? ""}`
                      : formatCnpj(row.cnpj)}
                  </Cell>
                  <Cell>{[row.city, row.state].filter(Boolean).join(" / ") || "—"}</Cell>
                  <Cell className={row.employeeCount ? undefined : "text-text-subtle"}>
                    {row.employeeCount}
                  </Cell>
                  <Cell className={row.gesCount ? undefined : "text-text-subtle"}>
                    {row.gesCount}
                  </Cell>
                  <Cell>
                    <StatusBadge tone={COMPANY_STATUS_TONE[row.status]}>
                      {COMPANY_STATUS_LABELS[row.status]}
                    </StatusBadge>
                  </Cell>
                  <Cell align="right">
                    <RowActions>
                      <EditIconLink href={`/companies/${row.id}/edit`} />
                      <DeleteCompany id={row.id} />
                    </RowActions>
                  </Cell>
                </GridRow>
              ))}
            </DataGrid>
            <ListFooter
              basePath="/companies"
              page={page}
              pageSize={pageSize}
              total={total}
              params={{ search: sp.search, state: sp.state }}
            />
          </>
        )}
      </ListCard>
    </div>
  );
}
