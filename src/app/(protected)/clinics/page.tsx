import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  CLINIC_STATUS_LABELS,
  clinicLocation,
} from "@/shared/domains/medicine/clinics";
import { formatCnpj } from "@/shared/domains/pgr/companies";
import { resolvePageParams } from "@/shared/pagination";
import { listClinicsAction } from "@/shared/server/actions/medicine/clinics";

import { EmptyState, PageHeader } from "../_ui/list";
import {
  Cell,
  DataGrid,
  GridHeader,
  GridRow,
  ListCard,
  ListFooter,
  ListToolbar,
  MonoCell,
  StatusBadge,
  ToolbarButton,
  ToolbarSearch,
  ViewIcon,
} from "../_ui/data-list";
import { ListErrorState, hrefWithParams } from "../_ui/list-error-state";
import { ClinicIcon } from "./_components/clinic-icon";
import { DeleteClinic } from "./_components/delete-clinic";

export const dynamic = "force-dynamic";

const TEMPLATE = "1.8fr 1.2fr 1.1fr 1.1fr 1.2fr 0.8fr 84px";

type SearchParams = Promise<{ search?: string; page?: string }>;

/** Clínicas/locais que executam os exames do PCMSO (questionário do médico, P2). */
export default async function ClinicsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const result = await listClinicsAction({ search: sp.search, page });
  const retryHref = hrefWithParams("/clinics", { search: sp.search, page: sp.page });

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      <PageHeader
        icon={<ClinicIcon />}
        title="Clínicas"
        description="Clínicas e locais que executam os exames do PCMSO"
      />

      <ListCard>
        <ListToolbar>
          <ToolbarSearch
            basePath="/clinics"
            placeholder="Buscar por nome, cidade ou CNPJ…"
            defaultValue={sp.search}
          />
          <ToolbarButton href="/clinics/new">Nova Clínica</ToolbarButton>
        </ListToolbar>

        {!result.ok ? (
          <ListErrorState
            isFlat
            code={result.error.code}
            title="Não foi possível carregar as clínicas"
            description="Isso não significa que não haja clínicas cadastradas. Tente novamente."
            retryHref={retryHref}
          />
        ) : result.data.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              isFlat
              message={
                sp.search
                  ? "Nenhuma clínica encontrada para a busca."
                  : "Nenhuma clínica cadastrada."
              }
            />
          </div>
        ) : (
          <>
            <DataGrid minWidth={900}>
              <GridHeader
                template={TEMPLATE}
                columns={[
                  { header: "Nome" },
                  { header: "CNPJ" },
                  { header: "Cidade/UF" },
                  { header: "Telefone" },
                  { header: "Contato" },
                  { header: "Status" },
                  { header: "Opções", align: "right" },
                ]}
              />
              {result.data.rows.map((row, i) => (
                <GridRow key={row.id} template={TEMPLATE} striped={i % 2 === 1}>
                  <Cell className="text-text font-semibold">{row.name}</Cell>
                  <MonoCell href={`/clinics/${row.id}/edit`}>
                    {formatCnpj(row.cnpj)}
                  </MonoCell>
                  <Cell>{clinicLocation(row)}</Cell>
                  <Cell className={row.phone ? undefined : "text-text-subtle"}>
                    {row.phone ?? "—"}
                  </Cell>
                  <Cell className={row.contactName ? undefined : "text-text-subtle"}>
                    {row.contactName ?? "—"}
                  </Cell>
                  <Cell>
                    <StatusBadge tone={row.status === "active" ? "green" : "neutral"}>
                      {CLINIC_STATUS_LABELS[row.status]}
                    </StatusBadge>
                  </Cell>
                  <Cell align="right">
                    <span className="flex items-center justify-end gap-1">
                      <a
                        href={`/clinics/${row.id}/edit`}
                        aria-label="Ver/editar clínica"
                        title="Ver/editar"
                        className="text-primary flex h-8 w-8 items-center justify-center rounded-[9px] transition-colors hover:bg-white/50"
                      >
                        <ViewIcon />
                      </a>
                      <DeleteClinic id={row.id} />
                    </span>
                  </Cell>
                </GridRow>
              ))}
            </DataGrid>
            <ListFooter
              basePath="/clinics"
              page={page}
              pageSize={pageSize}
              total={result.data.total}
              params={{ search: sp.search }}
            />
          </>
        )}
      </ListCard>
    </div>
  );
}
