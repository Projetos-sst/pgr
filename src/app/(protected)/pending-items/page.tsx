import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  PENDING_ERROR_REASON,
  PENDING_TAB_LABELS,
  PENDING_TABS,
  resolvePendingTab,
  summarizePendingTab,
  type PendingAudience,
  type PendingProviderView,
  type PendingTabSummary,
} from "@/shared/domains/platform/pending-providers";
import { getPendingOverviewAction } from "@/shared/server/actions/platform/pending-items";

import { ListErrorState } from "../_ui/list-error-state";
import { PageHeader } from "../_ui/list";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ tab?: string }>;

const TITLE = "Pendências";
const DESCRIPTION =
  "Minhas: o que só você pode fazer. Da organização: prazos do escritório, dentro do seu acesso.";

const TAB_EMPTY: Record<PendingAudience, string> = {
  mine: "Nada esperando uma ação sua agora.",
  org: "Nenhum prazo vencido ou a vencer no seu acesso.",
};

const tabHref = (tab: PendingAudience) => `/pending-items?tab=${tab}`;

/** Contagem da aba: com erro de leitura, nunca mostra um total como se estivesse completo. */
function tabCount(summary: PendingTabSummary): string {
  if (summary.failed === 0) return String(summary.count);
  return summary.count > 0 ? `${summary.count}+` : "?";
}

function SeverityTag({ view }: { view: PendingProviderView }) {
  const high = view.severity === "high";
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
        high
          ? "border-red-200 bg-red-500/10 text-red-700"
          : "border-amber-200 bg-amber-500/10 text-amber-700"
      }`}
    >
      {high ? "Urgente" : "Atenção"}
    </span>
  );
}

function PendingCard({ view }: { view: PendingProviderView }) {
  return (
    <li className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-3">
      <div className="flex items-start gap-3">
        <SeverityTag view={view} />
        <div>
          <h3 className="text-text text-sm font-bold">{view.title}</h3>
          <p className="text-text text-sm">{view.label}</p>
          <p className="text-text-subtle text-xs">{view.description}</p>
        </div>
      </div>
      {view.href ? (
        <Link
          href={view.href}
          aria-label={`Abrir: ${view.title}`}
          className="btn-primary rounded-pill self-start px-4 py-1.5 text-xs font-bold sm:self-auto"
        >
          Abrir →
        </Link>
      ) : null}
    </li>
  );
}

function ErrorCard({ view, tab }: { view: PendingProviderView; tab: PendingAudience }) {
  return (
    <li
      role="alert"
      className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-3"
    >
      <div>
        <h3 className="text-text text-sm font-bold">{view.title}</h3>
        <p className="text-sm text-amber-800">{PENDING_ERROR_REASON}</p>
      </div>
      {/* `<a>` comum: força nova requisição ao servidor (como o `ListErrorState`). */}
      <a
        href={tabHref(tab)}
        className="self-start text-xs font-semibold underline sm:self-auto"
      >
        Tentar de novo
      </a>
    </li>
  );
}

/**
 * Pendências (F8 · P9, §8.1): um nome só; duas abas reais — "Minhas" (atos que só quem pede
 * pode fazer) e "Da organização" (prazos do tenant no escopo de quem pede) —, a partir do
 * registro de provedores. Cada provedor falha sozinho: o cartão de erro diz que não foi
 * possível verificar e oferece "Tentar de novo"; nunca "tudo em dia" com leitura falha.
 */
export default async function PendingItemsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const result = await getPendingOverviewAction();

  if (!result.ok) {
    return (
      <div className="flex flex-col gap-6 px-6 py-8">
        <PageHeader title={TITLE} description={DESCRIPTION} />
        <ListErrorState
          title="Não foi possível carregar as pendências"
          description="Isso não significa que não há pendências. Tente novamente em instantes."
          code={result.error.code}
          retryHref="/pending-items"
        />
      </div>
    );
  }

  const views = result.data.providers;
  const tab = resolvePendingTab(sp.tab, views);
  const current = views.filter((view) => view.audience === tab);
  const pending = current.filter((view) => view.status === "ok" && (view.count ?? 0) > 0);
  const failed = current.filter((view) => view.status === "error");
  const clear = current.filter((view) => view.status === "ok" && view.count === 0);

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader title={TITLE} description={DESCRIPTION} />

      <nav aria-label="Abas das pendências" className="flex flex-wrap gap-2">
        {PENDING_TABS.map((key) => {
          const summary = summarizePendingTab(views, key);
          const active = key === tab;
          return (
            <Link
              key={key}
              href={tabHref(key)}
              aria-current={active ? "page" : undefined}
              title={
                summary.failed > 0
                  ? "Parte desta aba não pôde ser verificada agora."
                  : undefined
              }
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition-colors ${
                active
                  ? "bg-[#5b63f5] text-white shadow-md shadow-[#5b63f5]/30"
                  : "bg-white/50 text-[#52576e] hover:bg-white/80"
              }`}
            >
              {PENDING_TAB_LABELS[key]} ({tabCount(summary)})
            </Link>
          );
        })}
      </nav>

      <section
        aria-label={PENDING_TAB_LABELS[tab]}
        className="glass-panel rounded-2xl border border-white/60 p-6 shadow-xl"
      >
        {pending.length > 0 || failed.length > 0 ? (
          <ul className="flex flex-col divide-y divide-black/5">
            {pending.map((view) => (
              <PendingCard key={view.key} view={view} />
            ))}
            {failed.map((view) => (
              <ErrorCard key={view.key} view={view} tab={tab} />
            ))}
          </ul>
        ) : (
          <p className="text-text-subtle py-8 text-center text-sm">
            {current.length > 0 ? TAB_EMPTY[tab] : "Nada para mostrar nesta aba."}
          </p>
        )}

        {clear.length > 0 ? (
          <p className="text-text-subtle mt-4 border-t border-black/5 pt-4 text-xs">
            <span className="font-semibold">Em dia (verificado agora):</span>{" "}
            {clear.map((view) => view.title).join(" · ")}
          </p>
        ) : null}
      </section>
    </div>
  );
}
