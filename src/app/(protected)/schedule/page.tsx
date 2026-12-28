import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { SCHEDULE_EVENT_TYPE_LABELS } from "@/shared/domains/platform/scheduling";
import { resolvePageParams } from "@/shared/pagination";
import { listScheduleEventsAction } from "@/shared/server/actions/platform/scheduling";

import { hrefWithParams, ListErrorState } from "../_ui/list-error-state";
import {
  EmptyState,
  EmptyStateLink,
  PageHeader,
  Pagination,
  PrimaryLink,
  Table,
} from "../_ui/list";
import { EditRowAction, RowActions } from "../_ui/row-actions";
import { DeleteScheduleEvent } from "./_components/delete-schedule-event";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ eventType?: string; page?: string }>;

export default async function AgendaPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });
  const result = await listScheduleEventsAction({ eventType: sp.eventType, page });
  const { rows, total } = result.ok ? result.data : { rows: [], total: 0 };

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Agenda"
        description="Compromissos de SST: inspeções, treinamentos, exames e vencimentos."
        action={<PrimaryLink href="/schedule/new">Novo evento</PrimaryLink>}
      />

      <form method="get" className="flex gap-2">
        <select
          name="eventType"
          defaultValue={sp.eventType ?? ""}
          className="glass-input text-text rounded-card px-3 py-2 text-sm outline-none"
        >
          <option value="">Todos os tipos</option>
          {Object.entries(SCHEDULE_EVENT_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold transition-colors"
        >
          Filtrar
        </button>
      </form>

      {!result.ok ? (
        <ListErrorState
          title="Não foi possível carregar a agenda"
          description="A leitura falhou; isso não quer dizer que não haja eventos na agenda."
          code={result.error.code}
          retryHref={hrefWithParams("/schedule", sp)}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          message="Nenhum evento na agenda."
          action={<EmptyStateLink href="/schedule/new">Novo evento</EmptyStateLink>}
        />
      ) : (
        <Table headers={["Data", "Tipo", "Título", ""]}>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-white/50">
              <td className="px-4 py-2 tabular-nums">{row.eventDate}</td>
              <td className="px-4 py-2">{row.eventTypeLabel}</td>
              <td className="px-4 py-2">
                <Link
                  href={`/schedule/${row.id}/edit`}
                  className="font-medium hover:underline"
                >
                  {row.title}
                </Link>
              </td>
              <td className="px-4 py-2">
                <RowActions>
                  <EditRowAction href={`/schedule/${row.id}/edit`} />
                  <DeleteScheduleEvent id={row.id} />
                </RowActions>
              </td>
            </tr>
          ))}
        </Table>
      )}

      <Pagination
        basePath="/schedule"
        page={page}
        pageSize={pageSize}
        total={total}
        params={{ eventType: sp.eventType }}
      />
    </div>
  );
}
