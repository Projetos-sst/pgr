import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  INSPECTION_STATUS_LABELS,
  vehicularInspectionNumber,
} from "@/shared/domains/inspections/vehicular-inspections";
import { resolvePageParams } from "@/shared/pagination";
import { listVehicularInspectionsAction } from "@/shared/server/actions/inspections/vehicular-inspections";

import { ToolbarSearch, ToolbarSelect } from "../_ui/data-list";
import { hrefWithParams, ListErrorState } from "../_ui/list-error-state";
import {
  EmptyState,
  ListCard,
  ListToolbar,
  PageHeader,
  Pagination,
  PrimaryLink,
  Table,
} from "../_ui/list";
import { ChecklistRowAction, EditRowAction, RowActions } from "../_ui/row-actions";
import { StatusBadge, type StatusTone } from "../_ui/status-badge";
import { DeleteInspection } from "./_components/delete-inspection";
import { VehicleIcon } from "./_components/vehicle-icon";

export const dynamic = "force-dynamic";

const BASE = "/vehicular-inspections";

const STATUS_TONES: Record<string, StatusTone> = {
  completed: "green",
  in_progress: "amber",
  pending: "neutral",
  cancelled: "red",
};

function formatIsoDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("pt-BR");
}

type SearchParams = Promise<{ page?: string; status?: string; search?: string }>;

export default async function InspecoesVeicularesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const result = await listVehicularInspectionsAction({
    page,
    status: sp.status,
    search: sp.search,
  });
  const { rows, total } = result.ok ? result.data : { rows: [], total: 0 };
  const hasFilters = Boolean(sp.status || sp.search);

  return (
    <div className="animate-fade-slide-up mx-auto flex w-full max-w-[1320px] flex-col gap-[22px] px-5 pt-8 pb-10 sm:px-[30px]">
      <PageHeader
        title="Inspeções Veiculares"
        description="Checklists de inspeção aplicados à frota"
        icon={<VehicleIcon />}
      />

      <ListCard>
        <ListToolbar>
          <ToolbarSearch
            basePath={BASE}
            placeholder="Buscar por placa ou responsável…"
            defaultValue={sp.search}
            hidden={{ status: sp.status }}
          />
          <ToolbarSelect
            basePath={BASE}
            name="status"
            defaultValue={sp.status}
            emptyLabel="Todos os Status"
            hidden={{ search: sp.search }}
            options={Object.entries(INSPECTION_STATUS_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />

          <PrimaryLink href={`${BASE}/new`}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            Nova Inspeção
          </PrimaryLink>
        </ListToolbar>

        {!result.ok ? (
          <ListErrorState
            isFlat
            title="Não foi possível carregar as inspeções veiculares"
            description="A leitura falhou; isso não quer dizer que não haja inspeções registradas."
            code={result.error.code}
            retryHref={hrefWithParams("/vehicular-inspections", sp)}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            isFlat
            message={
              hasFilters
                ? "Nenhuma inspeção veicular corresponde aos filtros aplicados."
                : "Nenhuma inspeção veicular registrada até agora."
            }
          />
        ) : (
          <>
            <Table
              isBare
              isZebra
              headers={[
                "Nº",
                "Plano",
                "Placa",
                "Data",
                "Responsável",
                "Status",
                "Opções",
              ]}
            >
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-4 py-[11px] whitespace-nowrap sm:px-6">
                    <Link
                      href={`${BASE}/${row.id}`}
                      className="text-primary font-mono font-semibold hover:underline"
                    >
                      {vehicularInspectionNumber(row.id)}
                    </Link>
                  </td>
                  <td className="text-text px-4 py-[11px] font-semibold sm:px-6">
                    {row.planTitle ?? "—"}
                  </td>
                  <td className="text-text-muted px-4 py-[11px] font-mono font-semibold whitespace-nowrap sm:px-6">
                    {row.vehiclePlate ?? "—"}
                  </td>
                  <td className="text-text-muted px-4 py-[11px] font-semibold whitespace-nowrap tabular-nums sm:px-6">
                    {formatIsoDate(row.inspectedAt)}
                  </td>
                  <td className="px-4 py-[11px] sm:px-6">{row.responsible ?? "—"}</td>
                  <td className="px-4 py-[11px] sm:px-6">
                    <StatusBadge
                      tone={STATUS_TONES[row.status] ?? "neutral"}
                      label={row.statusLabel}
                    />
                  </td>
                  <td className="px-4 py-[11px] sm:px-6">
                    <RowActions>
                      <ChecklistRowAction href={`${BASE}/${row.id}`} />
                      <EditRowAction href={`${BASE}/${row.id}/edit`} />
                      <DeleteInspection id={row.id} />
                    </RowActions>
                  </td>
                </tr>
              ))}
            </Table>

            <Pagination
              basePath={BASE}
              page={page}
              pageSize={pageSize}
              total={total}
              params={{ status: sp.status, search: sp.search }}
            />
          </>
        )}
      </ListCard>
    </div>
  );
}
