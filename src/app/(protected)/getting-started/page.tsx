import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import type { TrailTrackView } from "@/shared/domains/platform/trail-tracks";
import { PAGE_SIZE_DEFAULT } from "@/shared/pagination";
import {
  loadCompanyTrail,
  loadOnboardingProgress,
  loadTrailCompanies,
} from "@/shared/server/platform/onboarding-progress";
import { getTenantSwitcher } from "@/shared/tenant/switcher";

import { ListErrorState } from "../_ui/list-error-state";
import { CompanyTrailView, TrailCompanyList } from "./_components/company-trail";
import { TrailProgressBar, TrailStepList } from "./_components/trail-step-card";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ company?: string; page?: string }>;

/**
 * Trilha de Sucesso (F8 · P4) em três recortes:
 * - Escritório (topo): primeira empresa → serviço habilitado → primeiro documento disponível;
 * - Empresas: lista das empresas visíveis com o resumo de cada serviço;
 * - Empresa aberta (`?company=<id>`): a trilha de cada serviço (PGR P1–P16, Medicina).
 *
 * Cada recorte é uma leitura própria (uma transação cada) e falha sozinho: o erro de um
 * nunca vira vazio nem "concluído" no outro. A empresa da URL é só um filtro: outro tenant
 * ou fora do escopo → "não encontrada".
 */
export default async function PrimeirosPassosPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const switcher = await getTenantSwitcher();
  const activeOrg = switcher?.options.find((o) => o.isActive);
  const orgName = activeOrg?.name ?? "sua organização";
  const pageNumber = Math.max(1, Math.trunc(Number(sp.page)) || 1);

  const progress = await loadOnboardingProgress();
  const companies = await loadTrailCompanies(pageNumber);
  // Com uma empresa só, a trilha dela já abre; com várias, a pessoa escolhe na lista.
  const selectedId =
    sp.company ??
    (companies.ok && companies.data.total === 1
      ? companies.data.rows[0]?.companyId
      : undefined);
  const trail = selectedId ? await loadCompanyTrail(selectedId) : null;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <div className="flex items-center gap-3.5">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#5b63f5]/15 text-[#5b63f5] shadow-xs">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
          </svg>
        </div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#1b1f2e]">
            Trilha de Sucesso — {orgName}
          </h1>
          <p className="text-xs font-medium text-[#7a7f97]">
            Acompanhe o progresso real do escritório e de cada empresa, por serviço.
          </p>
        </div>
      </div>

      {progress.ok ? (
        <OfficeTrack
          track={progress.data.tracks.find((t) => t.key === "office") ?? null}
        />
      ) : (
        <ListErrorState
          code={progress.error.code}
          title="Não foi possível carregar a Trilha de Sucesso"
          description="Isso não significa que nenhum passo foi concluído. Tente novamente."
          retryHref="/getting-started"
        />
      )}

      <section
        id="empresas"
        aria-labelledby="empresas-title"
        className="flex flex-col gap-3"
      >
        <h2
          id="empresas-title"
          className="text-xl font-extrabold tracking-tight text-[#1b1f2e]"
        >
          Empresas
        </h2>
        {companies.ok ? (
          <TrailCompanyList
            page={companies.data}
            selectedId={selectedId}
            pageNumber={pageNumber}
            pageSize={PAGE_SIZE_DEFAULT}
          />
        ) : (
          <ListErrorState
            code={companies.error.code}
            title="Não foi possível carregar as empresas da Trilha"
            description="Isso não significa que não há empresas. Tente novamente."
            retryHref="/getting-started#empresas"
          />
        )}
      </section>

      {trail ? (
        <section id="trilha-da-empresa" aria-label="Trilha da empresa">
          {trail.ok ? (
            <CompanyTrailView trail={trail.data} />
          ) : trail.error.code === "NOT_FOUND" ? (
            <ListErrorState
              code={trail.error.code}
              title="Empresa não encontrada ou fora do seu acesso"
              description="Escolha uma empresa da lista acima."
            />
          ) : (
            <ListErrorState
              code={trail.error.code}
              title="Não foi possível carregar a trilha da empresa"
              description="Isso não significa que as etapas estão pendentes. Tente novamente."
              retryHref={`/getting-started?company=${encodeURIComponent(selectedId ?? "")}`}
            />
          )}
        </section>
      ) : null}
    </div>
  );
}

function OfficeTrack({ track }: { track: TrailTrackView | null }) {
  if (!track?.summary)
    return (
      <ListErrorState
        title="Não foi possível carregar a Trilha do escritório"
        description="Isso não significa que nenhum passo foi concluído. Tente novamente."
        retryHref="/getting-started"
      />
    );
  return (
    <section aria-labelledby="escritorio-title" className="flex flex-col gap-3">
      <h2
        id="escritorio-title"
        className="text-xl font-extrabold tracking-tight text-[#1b1f2e]"
      >
        Escritório
      </h2>
      {track.summary.allDone ? (
        <div className="glass-panel flex items-center gap-4 rounded-2xl border border-[#10b981]/30 bg-[#10b981]/10 p-5 shadow-lg">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#10b981] text-lg font-bold text-white shadow-md shadow-[#10b981]/30">
            ✓
          </span>
          <p className="text-sm font-bold text-[#0e9f6e]">
            O escritório já tem o primeiro documento disponível. Acompanhe abaixo a trilha
            de cada empresa.
          </p>
        </div>
      ) : (
        <TrailProgressBar {...track.summary} />
      )}
      <TrailStepList steps={track.steps} retryHref="/getting-started" />
    </section>
  );
}
