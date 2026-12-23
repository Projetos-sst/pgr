import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  RISK_AUDIT_STATUSES,
  RISK_AUDIT_STATUS_LABELS,
  originTypeLabel,
  type RiskAuditListItem,
  type RiskAuditStatus,
} from "@/shared/domains/safety/risk-audit";
import { listRiskAuditsAction } from "@/shared/server/actions/safety/risk-audits";

import { ListErrorState } from "../_ui/list-error-state";
import { PageHeader } from "../_ui/list";
import { CreateRiskAudit } from "./_components/create-risk-audit";
import { RiskAuditTransition } from "./_components/risk-audit-transition";

export const dynamic = "force-dynamic";

/**
 * Resíduo F7: o kanban lia as 100 primeiras auditorias e cortava o resto sem aviso. Agora cada
 * coluna (status) é paginada no servidor, com o total real no cabeçalho e "Mostrando a–b de N".
 * A página de cada coluna vai na URL (`?awaiting_analysis=2`), independente das outras.
 */
const COLUMN_PAGE_SIZE = 25;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function columnPage(value: string | string[] | undefined): number {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function ColumnPager({
  status,
  page,
  total,
  pages,
}: {
  status: RiskAuditStatus;
  page: number;
  total: number;
  pages: Record<RiskAuditStatus, number>;
}) {
  if (total <= COLUMN_PAGE_SIZE && page === 1) return null;
  const lastPage = Math.max(1, Math.ceil(total / COLUMN_PAGE_SIZE));
  const href = (target: number) => {
    const query = new URLSearchParams();
    for (const s of RISK_AUDIT_STATUSES) {
      const value = s === status ? target : pages[s];
      if (value > 1) query.set(s, String(value));
    }
    const qs = query.toString();
    return qs ? `/risk-audits?${qs}` : "/risk-audits";
  };
  const label = RISK_AUDIT_STATUS_LABELS[status];
  // Página além da última (URL editada ou itens que saíram da coluna): nada de "101–30 de 30".
  if (page > lastPage)
    return (
      <nav
        aria-label={`Páginas de ${label}`}
        className="text-text-subtle flex items-center justify-between gap-2 text-[11px]"
      >
        <span>
          Página {page} não existe; a coluna tem {total} auditoria(s).
        </span>
        <Link href={href(lastPage)} className="hover:text-text underline">
          {total > 0 ? "Ir para a última página" : "Voltar ao início"}
        </Link>
      </nav>
    );
  const start = (page - 1) * COLUMN_PAGE_SIZE + 1;
  const end = Math.min(total, page * COLUMN_PAGE_SIZE);
  return (
    <nav
      aria-label={`Páginas de ${label}`}
      className="text-text-subtle flex items-center justify-between gap-2 text-[11px]"
    >
      <span>
        Mostrando {start}–{end} de {total}
      </span>
      <span className="flex gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} className="hover:text-text underline">
            Anteriores
          </Link>
        ) : null}
        {page < lastPage ? (
          <Link href={href(page + 1)} className="hover:text-text underline">
            Próximas
          </Link>
        ) : null}
      </span>
    </nav>
  );
}

function AuditCard({ audit }: { audit: RiskAuditListItem }) {
  return (
    <div className="glass-panel rounded-card flex flex-col gap-2 p-3">
      <div className="flex items-start justify-between gap-2">
        <span className="text-text-subtle font-mono text-[10px] uppercase">
          {originTypeLabel(audit.origin.type)}
        </span>
        <span className="rounded-pill bg-primary-ring text-primary-strong px-2 py-0.5 text-[10px] font-semibold">
          {audit.planCount} plano(s)
        </span>
      </div>
      <Link
        href={`/risk-audits/${audit.id}`}
        className="text-text text-sm font-medium hover:underline"
      >
        {audit.origin.removed ? (
          <span className="text-text-subtle italic">Origem removida</span>
        ) : (
          (audit.origin.title ?? "—")
        )}
      </Link>
      <div className="text-text-subtle flex flex-col gap-0.5 text-[11px]">
        <span>Criada: {audit.createdAt.slice(0, 10)}</span>
        {audit.startedAt ? <span>Iniciada: {audit.startedAt.slice(0, 10)}</span> : null}
        {audit.completedAt ? (
          <span>Concluída: {audit.completedAt.slice(0, 10)}</span>
        ) : null}
      </div>
      <RiskAuditTransition id={audit.id} current={audit.status as RiskAuditStatus} />
    </div>
  );
}

export default async function RiskAuditsPage({
  searchParams,
}: {
  searchParams?: SearchParams;
} = {}) {
  await requireOfficeStaffPage();
  const sp = (await searchParams) ?? {};
  const pages = Object.fromEntries(
    RISK_AUDIT_STATUSES.map((status) => [status, columnPage(sp[status])]),
  ) as Record<RiskAuditStatus, number>;
  // Origens (risco/incidente) com busca no servidor dentro de `CreateRiskAudit` (§18).
  const results = await Promise.all(
    RISK_AUDIT_STATUSES.map((status) =>
      listRiskAuditsAction({ status, page: pages[status], pageSize: COLUMN_PAGE_SIZE }),
    ),
  );
  const failed = results.find((r) => !r.ok);
  const auditsResult = failed ?? results[0];
  const columns = new Map(
    RISK_AUDIT_STATUSES.map((status, i) => {
      const r = results[i];
      return [status, r.ok ? r.data : { rows: [], total: 0 }] as const;
    }),
  );

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Auditorias de Risco"
        description="Kanban de análise por origem (risco ou incidente). Transições são sempre explícitas."
      />

      <CreateRiskAudit />

      {!auditsResult.ok ? (
        // Erro ≠ vazio: sem isto o kanban mostrava três colunas "(0)".
        <ListErrorState
          title="Não foi possível carregar as auditorias"
          description="A leitura falhou; isso não quer dizer que não haja auditorias registradas."
          code={auditsResult.error.code}
          retryHref="/risk-audits"
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {RISK_AUDIT_STATUSES.map((status) => {
            const { rows: column, total } = columns.get(status)!;
            return (
              <section key={status} className="flex flex-col gap-3">
                <h2 className="text-text-muted text-sm font-semibold">
                  {RISK_AUDIT_STATUS_LABELS[status]}{" "}
                  <span className="text-text-subtle">({total})</span>
                </h2>
                <ColumnPager
                  status={status}
                  page={pages[status]}
                  total={total}
                  pages={pages}
                />
                <div className="flex flex-col gap-3">
                  {column.length === 0 ? (
                    <p className="glass-card text-text-subtle rounded-card px-4 py-6 text-center text-xs">
                      {total > 0 ? "Nada nesta página." : "Nenhuma auditoria."}
                    </p>
                  ) : (
                    column.map((audit) => <AuditCard key={audit.id} audit={audit} />)
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
