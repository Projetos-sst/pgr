import Link from "next/link";

import {
  companyHubSections,
  hubDocumentLifecycle,
  hubSectionLinks,
  hubSectionVisibility,
  trackStatesOf,
  type CompanyHubSection,
  hubLinkContext,
  type HubDocumentView,
  type HubLinkContext,
} from "@/shared/domains/platform/company-hub";
import type { TrailTrackView } from "@/shared/domains/platform/trail-tracks";
import type { CompanyTrail } from "@/shared/server/platform/onboarding-core";

import { StatusBadge } from "../../../../_ui/data-list";
import { DocumentStatusBadge } from "../../../../_ui/document-status-badge";
import { companyTrailHref } from "../../../../getting-started/_components/company-trail";
import {
  TrailProgressBar,
  TrailStepCard,
} from "../../../../getting-started/_components/trail-step-card";

/** Rótulo do estado do serviço para quem pede (nunca "desabilitado" quando a leitura falhou). */
const SERVICE_STATE: Record<
  Exclude<TrailTrackView["state"], "restricted">,
  { label: string; tone: "green" | "neutral" | "red" }
> = {
  active: { label: "Habilitado", tone: "green" },
  not_enabled: { label: "Não habilitado", tone: "neutral" },
  error: { label: "Não verificado", tone: "red" },
};

const DOCUMENT_NAME: Record<string, string> = { pgr: "PGR", medicine: "PCMSO" };

/**
 * Estado de um documento no hub: o nome do documento e o `DocumentStatusBadge` único (P6), com
 * o significado completo para leitores de tela ("Estado do PGR: …"). Quando alguém precisa agir
 * (aprovação, correção), o rótulo diz quem ("{estado} · {ator}"), com o mesmo ator e texto da
 * etapa da trilha.
 */
export function HubDocumentBadge({ name, doc }: { name: string; doc: HubDocumentView }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span aria-hidden className="text-text-muted text-xs font-bold">
        {name}
      </span>
      <DocumentStatusBadge
        {...hubDocumentLifecycle(doc)}
        subject={name}
        role={doc.state === "error" ? "alert" : "img"}
        data-testid={`hub-document-${name.toLowerCase()}`}
        data-state={doc.state}
        data-actor={doc.actor ?? undefined}
      />
    </span>
  );
}

/**
 * Um serviço da empresa: estado, documento, progresso e próximo passo da trilha. Só aparece
 * para quem tem o serviço na sua área (o `restricted` não chega aqui). O próximo passo reusa o
 * cartão da Trilha: quem não pode agir vê "Aguardando…", sem botão.
 */
function ServiceCard({
  track,
  document,
  retryHref,
  trailHref,
}: {
  track: TrailTrackView;
  document: HubDocumentView | null;
  retryHref: string;
  trailHref: string;
}) {
  if (track.state === "restricted") return null;
  const state = SERVICE_STATE[track.state];
  const essentials = track.steps.filter((step) => step.group === "essential");
  const next = track.next;
  const nextNumber = next ? essentials.findIndex((step) => step.key === next.key) + 1 : 0;
  return (
    <article
      data-testid={`hub-service-${track.key}`}
      data-state={track.state}
      aria-labelledby={`hub-service-${track.key}-title`}
      className="glass-card flex flex-col gap-4 rounded-[20px] p-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h3
          id={`hub-service-${track.key}-title`}
          className="text-text text-base font-extrabold tracking-tight"
        >
          {track.title}
        </h3>
        <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
      </header>

      {track.state === "error" ? (
        <p role="alert" className="text-xs font-semibold text-red-800">
          Não foi possível verificar este serviço agora. Isso não significa que ele está
          desabilitado.{" "}
          <a href={retryHref} className="underline">
            Tentar novamente
          </a>
        </p>
      ) : null}

      {track.state === "not_enabled" ? (
        <p className="text-text-muted text-xs font-medium">
          O serviço não está habilitado para esta empresa: os documentos e as páginas dele
          aparecem depois de habilitar.
        </p>
      ) : null}

      {document ? (
        <HubDocumentBadge name={DOCUMENT_NAME[track.key] ?? track.title} doc={document} />
      ) : null}

      {track.state === "active" && track.summary ? (
        track.summary.allDone ? (
          <p className="text-sm font-bold text-[#0e9f6e]">
            ✓ As etapas essenciais deste serviço estão concluídas.
          </p>
        ) : (
          <TrailProgressBar {...track.summary} label="etapas essenciais concluídas" />
        )
      ) : null}

      {next ? (
        <div className="flex flex-col gap-2">
          <span className="text-text-muted text-[11px] font-extrabold tracking-wider uppercase">
            Próximo passo
          </span>
          <TrailStepCard
            step={next}
            number={Math.max(nextNumber, 1)}
            all={track.steps}
            retryHref={retryHref}
          />
        </div>
      ) : null}

      {track.state === "active" ? (
        <Link href={trailHref} className="text-primary w-fit text-xs font-bold underline">
          Ver a trilha completa
        </Link>
      ) : null}
    </article>
  );
}

/** Seção de links do registro. Erro de verificação do serviço aparece como erro, nunca vazio. */
function HubSection({
  section,
  visibility,
  ctx,
  retryHref,
}: {
  section: CompanyHubSection;
  visibility: "visible" | "error";
  ctx: HubLinkContext;
  retryHref: string;
}) {
  return (
    <section
      id={section.anchor}
      data-testid={`hub-section-${section.key}`}
      aria-labelledby={`hub-section-${section.key}-title`}
      className="glass-card flex scroll-mt-24 flex-col gap-4 rounded-[20px] p-6"
    >
      <h3
        id={`hub-section-${section.key}-title`}
        className="text-text text-base font-extrabold tracking-tight"
      >
        {section.title}
      </h3>
      {visibility === "error" ? (
        <p role="alert" className="text-xs font-semibold text-red-800">
          Não foi possível verificar se o serviço está habilitado, então as páginas dele
          não foram listadas.{" "}
          <a href={retryHref} className="underline">
            Tentar novamente
          </a>
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {hubSectionLinks(section, ctx).map((link) => (
            <li key={link.key}>
              <Link
                href={link.href(ctx)}
                data-testid={`hub-link-${section.key}.${link.key}`}
                className="glass-input text-text hover:text-primary flex h-11 items-center rounded-xl px-4 text-[13px] font-bold transition-colors"
              >
                {link.label} →
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Corpo do hub: serviços (estado, documento, trilha e próximo passo) e as seções de links do
 * registro `companyHubSections`. Serviço fora do acesso não aparece (o colaborador só vê as
 * seções da área dele); serviço não habilitado não tem links; leitura que falhou mostra o erro
 * só na parte dela.
 */
export function CompanyHub({
  trail,
  canWriteHealth = false,
}: {
  trail: CompanyTrail;
  /** F8 · M2: escrita na área Saúde confirmada (`loadEffectiveCapabilities`). */
  canWriteHealth?: boolean;
}) {
  const states = trackStatesOf(trail.tracks);
  const retryHref = `/companies/${encodeURIComponent(trail.companyId)}`;
  const trailHref = companyTrailHref(trail.companyId);
  const ctx: HubLinkContext = hubLinkContext(trail, { canWriteHealth });
  const services = trail.tracks.filter((track) => track.key !== "office");
  const restricted = services.filter((track) => track.state === "restricted");
  const documentOf = (key: string) =>
    key === "pgr"
      ? trail.documents.pgr
      : key === "medicine"
        ? trail.documents.pcmso
        : null;
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="hub-services-title" className="flex flex-col gap-3">
        <h2
          id="hub-services-title"
          className="text-text text-xl font-extrabold tracking-tight"
        >
          Serviços e documentos
        </h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {services.map((track) => (
            <ServiceCard
              key={track.key}
              track={track}
              document={documentOf(track.key)}
              retryHref={retryHref}
              trailHref={trailHref}
            />
          ))}
        </div>
        {restricted.length > 0 ? (
          <p data-testid="hub-restricted" className="text-text-muted text-xs font-medium">
            Fora do seu acesso: {restricted.map((track) => track.title).join(", ")}. Se
            precisar, fale com o administrador do escritório.
          </p>
        ) : null}
      </section>

      <section aria-labelledby="hub-sections-title" className="flex flex-col gap-3">
        <h2
          id="hub-sections-title"
          className="text-text text-xl font-extrabold tracking-tight"
        >
          Páginas da empresa
        </h2>
        {companyHubSections.map((section) => {
          const visibility = hubSectionVisibility(section, states);
          return visibility === "hidden" ? null : (
            <HubSection
              key={section.key}
              section={section}
              visibility={visibility}
              ctx={ctx}
              retryHref={retryHref}
            />
          );
        })}
      </section>
    </div>
  );
}
