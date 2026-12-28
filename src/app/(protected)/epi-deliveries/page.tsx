import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { epiDeliveryLifecycle } from "@/shared/domains/documents/lifecycle";
import { resolvePageParams } from "@/shared/pagination";
import { listDeliveriesAction } from "@/shared/server/actions/pgr/epi-deliveries";

import { DocumentStatusBadge } from "../_ui/document-status-badge";
import { EmptyState, PageHeader, Pagination, SearchForm, Table } from "../_ui/list";
import { hrefWithParams, ListErrorState } from "../_ui/list-error-state";
import { DeliverToEmployee } from "./_components/deliver-to-employee";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ page?: string; search?: string }>;

/** Data `YYYY-MM-DD` → `dd/mm/aaaa` sem `Date` (evita deslocamento de fuso). */
function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

/**
 * Entregas de EPI (F8 · P8, G-23): a entrega só era alcançável por Funcionários → ficha.
 * Esta lista dá entrada pelo menu e leva à ficha do funcionário, onde ficam a entrega, a
 * assinatura e a devolução. Só leitura, pela Action existente (`listDeliveriesAction`,
 * mesmo repositório da REST `GET /api/v1/epi-deliveries`).
 */
export default async function EpiDeliveriesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const search = sp.search?.trim() || undefined;
  const { page, pageSize } = resolvePageParams({
    page: sp.page ? Number(sp.page) : undefined,
  });

  const result = await listDeliveriesAction({ page, search });

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Entregas de EPI"
        description="Entregas registradas e a assinatura de cada uma. Para entregar um EPI, escolha o funcionário: a ficha dele abre na seção de entregas."
      />

      <DeliverToEmployee />

      <SearchForm
        basePath="/epi-deliveries"
        placeholder="Buscar por funcionário"
        defaultValue={search}
      />

      {!result.ok ? (
        <ListErrorState
          title="Não foi possível carregar as entregas de EPI"
          description="A leitura falhou; isso não quer dizer que não haja entregas."
          code={result.error.code}
          retryHref={hrefWithParams("/epi-deliveries", { search, page: sp.page })}
        />
      ) : result.data.rows.length === 0 ? (
        <EmptyState
          message={
            search
              ? "Nenhuma entrega encontrada para a busca."
              : "Nenhuma entrega de EPI registrada. A entrega é feita na ficha do funcionário."
          }
          action={
            search ? null : (
              <Link
                href="/employees"
                className="text-primary-strong text-sm font-bold underline-offset-2 hover:underline"
              >
                Abrir Funcionários
              </Link>
            )
          }
        />
      ) : (
        <>
          <Table headers={["Funcionário", "Data", "Itens", "Situação", "Ação"]}>
            {result.data.rows.map((row) => (
              <tr key={row.id} className="border-t border-white/50">
                <td className="px-4 py-2">{row.employeeName}</td>
                <td className="px-4 py-2">{formatDate(row.deliveryDate)}</td>
                <td className="px-4 py-2">{row.itemCount}</td>
                <td className="px-4 py-2">
                  <DocumentStatusBadge
                    {...epiDeliveryLifecycle(row.signatureStatus)}
                    subject="registro de entrega"
                  />
                </td>
                <td className="px-4 py-2">
                  <Link
                    href={`/employees/${row.employeeId}`}
                    className="text-primary-strong font-semibold underline-offset-2 hover:underline"
                  >
                    Abrir ficha
                  </Link>
                </td>
              </tr>
            ))}
          </Table>
          <Pagination
            basePath="/epi-deliveries"
            page={page}
            pageSize={pageSize}
            total={result.data.total}
            params={{ search }}
          />
        </>
      )}
    </div>
  );
}
