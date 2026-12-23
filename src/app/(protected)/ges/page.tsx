import { StatusBadge } from "@/app/(protected)/_ui/status-badge";
import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { resolvePageParams } from "@/shared/pagination";
import { listGesAction } from "@/shared/server/actions/pgr/ges";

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
  ToolbarButton,
  ToolbarSearch,
} from "../_ui/data-list";
import { hrefWithParams, ListErrorState } from "../_ui/list-error-state";
import { EmptyState, EmptyStateLink, PageHeader } from "../_ui/list";
import { CopyGesLink, CopyGesToolbarLink } from "./_components/copy-ges-link";
import { DeleteGes } from "./_components/delete-ges";
import { GesIcon } from "./_components/ges-icon";

export const dynamic = "force-dynamic";

const TEMPLATE = "1.8fr 2.4fr 0.9fr 120px";

type SearchParams = Promise<{
  search?: string;
  page?: string;
  companyId?: string;
  workUnitId?: string;
}>;

export default async function GesPage({ searchParams }: { searchParams: SearchParams }) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const result = await listGesAction({
    search: sp.search,
    companyId: sp.companyId,
    workUnitId: sp.workUnitId,
    page,
  });
  const { rows, total, totalWorkers } = result.ok
    ? result.data
    : { rows: [], total: 0, totalWorkers: 0 };

  const filters = { companyId: sp.companyId, workUnitId: sp.workUnitId };

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      <PageHeader
        icon={<GesIcon />}
        title="GES"
        description={
          result.ok
            ? `Grupos de Exposição Similar · ${totalWorkers} ${totalWorkers === 1 ? "trabalhador exposto" : "trabalhadores expostos"}`
            : "Grupos de Exposição Similar"
        }
      />

      <ListCard>
        <ListToolbar>
          <ToolbarSearch
            basePath="/ges"
            placeholder="Buscar por nome ou descrição…"
            defaultValue={sp.search}
            hidden={filters}
          />
          <CopyGesToolbarLink />
          <ToolbarButton href="/ges/new">Novo GES</ToolbarButton>
        </ListToolbar>

        {!result.ok ? (
          <div className="p-6">
            <ListErrorState
              isFlat
              title="Não foi possível carregar os GES"
              description="A leitura falhou; isso não quer dizer que não haja GES cadastrados."
              code={result.error.code}
              retryHref={hrefWithParams("/ges", sp)}
            />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              message={
                sp.search
                  ? "Nenhum GES encontrado para a busca."
                  : "Nenhum GES cadastrado."
              }
              action={
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <EmptyStateLink href="/ges/new">Novo GES</EmptyStateLink>
                  <Link
                    href="/ges/copy"
                    className="glass-input text-text-muted hover:text-text rounded-pill inline-flex h-11 items-center justify-center px-5 text-sm font-bold transition-colors"
                  >
                    Copiar GES
                  </Link>
                </div>
              }
            />
          </div>
        ) : (
          <>
            <DataGrid minWidth={760}>
              <GridHeader
                template={TEMPLATE}
                columns={[
                  { header: "Setor / GES" },
                  { header: "Descrição do processo" },
                  { header: "Expostos" },
                  { header: "Opções", align: "right" },
                ]}
              />
              {rows.map((row, i) => (
                <GridRow key={row.id} template={TEMPLATE} striped={i % 2 === 1}>
                  <Cell>
                    <span className="flex items-center gap-3">
                      <AvatarBadge name={row.name} />
                      <span className="text-text font-semibold">{row.name}</span>
                      {row.isPreviousVersion ? (
                        <StatusBadge tone="neutral" label="Versão anterior" />
                      ) : null}
                    </span>
                  </Cell>
                  <Cell className="text-text-muted">{row.processDescription ?? "—"}</Cell>
                  <Cell className="text-text-subtle">
                    <span className="flex items-center gap-2">
                      {row.exposedWorkers}
                      {row.exposedAdjusted ? (
                        <>
                          <span className="text-text-subtle text-xs">
                            (soma {row.computedExposedWorkers})
                          </span>
                          <StatusBadge tone="amber" label="Ajustado" />
                        </>
                      ) : null}
                    </span>
                  </Cell>
                  <Cell align="right">
                    <RowActions>
                      <EditIconLink href={`/ges/${row.id}/edit`} />
                      <CopyGesLink id={row.id} name={row.name} />
                      <DeleteGes id={row.id} />
                    </RowActions>
                  </Cell>
                </GridRow>
              ))}
            </DataGrid>
            <ListFooter
              basePath="/ges"
              page={page}
              pageSize={pageSize}
              total={total}
              params={{ search: sp.search, ...filters }}
            />
          </>
        )}
      </ListCard>
    </div>
  );
}
