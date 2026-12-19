import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { resolvePageParams } from "@/shared/pagination";
import { listCategoriesAction } from "@/shared/server/actions/pgr/categories";
import { CATEGORY_TYPE_LABELS, type CategoryType } from "@/shared/domains/pgr/categories";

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
} from "../_ui/data-list";
import { hrefWithParams, ListErrorState } from "../_ui/list-error-state";
import { EmptyState, EmptyStateLink, PageHeader } from "../_ui/list";
import { CategoryIcon } from "./_components/category-icon";
import { DeleteCategory } from "./_components/delete-category";

export const dynamic = "force-dynamic";

const TYPE_FILTERS: { value: string; label: string }[] = [
  { value: "", label: "Todos" },
  { value: "epi", label: "EPI" },
  { value: "machine", label: "Máquina" },
  { value: "supply", label: "Insumo" },
];

const TEMPLATE = "1fr 2fr 1.2fr 1.3fr 1.1fr 84px";

function parseType(value?: string): CategoryType | undefined {
  return value === "epi" || value === "machine" || value === "supply" ? value : undefined;
}

type SearchParams = Promise<{ search?: string; page?: string; type?: string }>;

export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const type = parseType(sp.type);
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const result = await listCategoriesAction({ search: sp.search, type, page });
  const { rows, total } = result.ok ? result.data : { rows: [], total: 0 };

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-[22px] px-5 pt-8 pb-10 sm:px-[30px]">
      <PageHeader
        icon={<CategoryIcon />}
        title="Categorias"
        description="Catálogo de EPIs, máquinas e insumos do escritório"
      />

      <ListCard>
        <ListToolbar>
          <ToolbarSearch
            basePath="/categories"
            placeholder="Buscar por nome…"
            defaultValue={sp.search}
            hidden={{ type: sp.type }}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {TYPE_FILTERS.map((filter) => {
              const active = (sp.type ?? "") === filter.value;
              const query = new URLSearchParams();
              if (filter.value) query.set("type", filter.value);
              if (sp.search) query.set("search", sp.search);
              const qs = query.toString();
              return (
                <Link
                  key={filter.label}
                  href={`/categories${qs ? `?${qs}` : ""}`}
                  className={`rounded-xl px-3.5 py-2 text-[13px] font-semibold transition-colors ${
                    active
                      ? "btn-primary"
                      : "text-text-muted hover:text-text border border-white/70 bg-white/50"
                  }`}
                >
                  {filter.label}
                </Link>
              );
            })}
          </div>
          <ToolbarButton href="/categories/new">Nova Categoria</ToolbarButton>
        </ListToolbar>

        {!result.ok ? (
          <div className="p-6">
            <ListErrorState
              isFlat
              title="Não foi possível carregar as categorias"
              description="A leitura falhou; isso não quer dizer que não haja categorias cadastradas."
              code={result.error.code}
              retryHref={hrefWithParams("/categories", sp)}
            />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              isFlat
              message={
                sp.search || type
                  ? "Nenhuma categoria encontrada para a busca."
                  : "Nenhuma categoria cadastrada."
              }
              action={
                <EmptyStateLink href="/categories/new">Nova Categoria</EmptyStateLink>
              }
            />
          </div>
        ) : (
          <>
            <DataGrid minWidth={840}>
              <GridHeader
                template={TEMPLATE}
                columns={[
                  { header: "Código" },
                  { header: "Categoria" },
                  { header: "Tipo" },
                  { header: "Itens Vinculados" },
                  { header: "Status" },
                  { header: "Opções", align: "right" },
                ]}
              />
              {rows.map((row, i) => (
                <GridRow key={row.id} template={TEMPLATE} striped={i % 2 === 1}>
                  <Cell className="text-text-subtle font-mono">—</Cell>
                  <Cell>
                    <span className="flex items-center gap-3">
                      <AvatarBadge name={row.name} />
                      <span className="text-text font-semibold">{row.name}</span>
                    </span>
                  </Cell>
                  <Cell>
                    <StatusBadge tone={row.type === "epi" ? "indigo" : "neutral"}>
                      {CATEGORY_TYPE_LABELS[row.type]}
                    </StatusBadge>
                  </Cell>
                  <Cell className={row.itemCount ? undefined : "text-text-subtle"}>
                    {row.itemCount ? `${row.itemCount} item(ns)` : "—"}
                  </Cell>
                  <Cell>
                    <StatusBadge tone={row.isActive ? "green" : "neutral"}>
                      {row.isActive ? "Ativa" : "Inativa"}
                    </StatusBadge>
                  </Cell>
                  <Cell align="right">
                    <RowActions>
                      <EditIconLink href={`/categories/${row.id}/edit`} />
                      <DeleteCategory id={row.id} />
                    </RowActions>
                  </Cell>
                </GridRow>
              ))}
            </DataGrid>
            <ListFooter
              basePath="/categories"
              page={page}
              pageSize={pageSize}
              total={total}
              params={{ search: sp.search, type: sp.type }}
            />
          </>
        )}
      </ListCard>
    </div>
  );
}
