import Link from "next/link";

import type {
  TrailTrackBrief,
  TrailTrackView,
} from "@/shared/domains/platform/trail-tracks";
import type { Paginated } from "@/shared/pagination";
import type {
  CompanyTrail,
  TrailCompanySummary,
} from "@/shared/server/platform/onboarding-core";

import { PgrReadinessCheck } from "./pgr-readiness-check";
import { TrailProgressBar, TrailStepList } from "./trail-step-card";

/**
 * Link de `/getting-started` que preserva a página da lista e a empresa aberta (revisão da
 * P4, P2-4): trocar de página não fecha a empresa, e abrir uma empresa não volta à página 1.
 */
function gettingStartedHref(
  { page, company }: { page?: number; company?: string },
  hash: string,
): string {
  const params = new URLSearchParams();
  if (page !== undefined && page > 1) params.set("page", String(page));
  if (company) params.set("company", company);
  const query = params.toString();
  return `/getting-started${query ? `?${query}` : ""}#${hash}`;
}

export const companyTrailHref = (companyId: string, page?: number) =>
  gettingStartedHref({ page, company: companyId }, "trilha-da-empresa");

const companiesPageHref = (page: number, company?: string) =>
  gettingStartedHref({ page: Math.max(page, 1), company }, "empresas");

/** Rótulo curto do estado de um serviço na lista de empresas. */
function serviceLabel(track: TrailTrackBrief): string {
  switch (track.state) {
    case "restricted":
      return "Fora do seu acesso";
    case "error":
      return "Não verificado";
    case "not_enabled":
      return "Não habilitado";
    case "active":
      if (!track.summary) return "Habilitado";
      return track.summary.allDone ? "Concluído" : `${track.summary.percent}%`;
  }
}

const SHORT_TITLES: Record<string, string> = { pgr: "PGR", medicine: "Medicina" };

/** Lista de empresas visíveis com o resumo de cada serviço; o nome abre a trilha da empresa. */
export function TrailCompanyList({
  page,
  selectedId,
  pageNumber,
  pageSize,
}: {
  page: Paginated<TrailCompanySummary>;
  selectedId?: string;
  pageNumber: number;
  pageSize: number;
}) {
  if (page.total === 0)
    return (
      <p className="text-text-muted text-sm">
        Nenhuma empresa cadastrada ainda. Comece pela primeira etapa do escritório.
      </p>
    );
  const lastPage = Math.max(1, Math.ceil(page.total / pageSize));
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {page.rows.map((row) => (
          <li
            key={row.companyId}
            data-testid={`trail-company-${row.companyId}`}
            className="glass-panel flex flex-col gap-2 rounded-2xl border border-white/60 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <Link
              href={companyTrailHref(row.companyId, pageNumber)}
              aria-current={row.companyId === selectedId ? "true" : undefined}
              className="font-bold text-[#1b1f2e] underline-offset-2 hover:underline aria-[current=true]:text-[#5b63f5]"
            >
              {row.name}
            </Link>
            <span className="flex flex-wrap gap-2 text-xs">
              {row.tracks.map((track) => (
                <span
                  key={track.key}
                  data-testid={`trail-company-service-${track.key}`}
                  className="rounded-full border border-black/10 bg-white/60 px-3 py-1 font-semibold text-[#52576e]"
                >
                  {SHORT_TITLES[track.key] ?? track.title}: {serviceLabel(track)}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {lastPage > 1 ? (
        <nav aria-label="Páginas de empresas" className="flex items-center gap-3 text-xs">
          {pageNumber > 1 ? (
            <Link href={companiesPageHref(pageNumber - 1, selectedId)}>← Anteriores</Link>
          ) : null}
          <span>
            Página {pageNumber} de {lastPage}
          </span>
          {pageNumber < lastPage ? (
            <Link href={companiesPageHref(pageNumber + 1, selectedId)}>Próximas →</Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

/** Uma trilha de serviço. O erro de um serviço não esconde nem zera os outros. */
function ServiceTrack({
  track,
  companyId,
  pgrId,
}: {
  track: TrailTrackView;
  companyId: string;
  pgrId: string | null;
}) {
  const retryHref = companyTrailHref(companyId);
  return (
    <section
      data-testid={`trail-track-${track.key}`}
      data-state={track.state}
      aria-labelledby={`trail-track-${track.key}-title`}
      className="flex flex-col gap-3"
    >
      <h3
        id={`trail-track-${track.key}-title`}
        className="text-lg font-extrabold tracking-tight text-[#1b1f2e]"
      >
        {track.title}
      </h3>
      {track.state === "restricted" ? (
        <p className="text-text-muted text-xs font-medium">
          Fora do seu acesso. Se precisar deste serviço, fale com o administrador do
          escritório.
        </p>
      ) : null}
      {track.state === "error" ? (
        <p role="alert" className="text-xs font-semibold text-red-800">
          Não foi possível verificar este serviço agora. Isso não significa que ele está
          desabilitado.{" "}
          <Link href={retryHref} className="underline">
            Tentar novamente
          </Link>
        </p>
      ) : null}
      {track.state === "active" && track.summary ? (
        track.summary.allDone ? (
          <p className="text-sm font-bold text-[#0e9f6e]">
            ✓ PGR publicado: as etapas essenciais deste serviço estão concluídas.
          </p>
        ) : (
          <TrailProgressBar {...track.summary} label="etapas essenciais concluídas" />
        )
      ) : null}
      {track.state === "not_enabled" ? (
        <p className="text-text-muted text-xs font-medium">
          O serviço não está habilitado para esta empresa: as etapas aparecem depois de
          habilitar.
        </p>
      ) : null}
      {track.steps.length > 0 && track.state !== "error" ? (
        <TrailStepList
          steps={track.steps}
          retryHref={retryHref}
          detail={(step) =>
            step.key === "pgr.signed" &&
            pgrId &&
            step.status !== "done" &&
            step.status !== "error" ? (
              <PgrReadinessCheck pgrId={pgrId} />
            ) : null
          }
        />
      ) : null}
    </section>
  );
}

/** Trilha da empresa aberta: um bloco por serviço. */
export function CompanyTrailView({ trail }: { trail: CompanyTrail }) {
  return (
    <div className="flex flex-col gap-6">
      <h2 className="text-xl font-extrabold tracking-tight text-[#1b1f2e]">
        Trilha da empresa — {trail.name}
      </h2>
      {trail.tracks.map((track) => (
        <ServiceTrack
          key={track.key}
          track={track}
          companyId={trail.companyId}
          pgrId={trail.pgrId}
        />
      ))}
    </div>
  );
}
