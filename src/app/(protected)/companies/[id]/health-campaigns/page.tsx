import Link from "next/link";
import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  campaignMonthLabel,
  formatCampaignPeriod,
  HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE,
  HEALTH_CAMPAIGN_STATUS_LABELS,
  HEALTH_CAMPAIGN_STATUS_TONES,
  HEALTH_CAMPAIGN_STATUSES,
  healthCampaignOriginLabel,
  type HealthCampaignStatus,
} from "@/shared/domains/medicine/health-campaigns";
import { PAGE_SIZE_MAX } from "@/shared/pagination";
import { listHealthCampaignsAction } from "@/shared/server/actions/medicine/health-campaigns";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader, PrimaryLink } from "../../../_ui/list";
import { SectionLoadError } from "../../../_ui/section-load-error";
import { StatusBadge } from "../../../_ui/status-badge";
import { CatalogSuggestForm } from "./_components/catalog-suggest-form";

export const dynamic = "force-dynamic";

/**
 * Campanhas de saúde da empresa (NOB-108; resposta do médico, P5): plano anual por mês, com a
 * situação de cada campanha, e a sugestão a partir do calendário do Ministério da Saúde (só
 * sugestão). Equipe do escritório planeja e registra a realização; sem dado clínico individual.
 */
export default async function HealthCampaignsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ year?: string; status?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const sp = await searchParams;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const currentYear = Number(todayInSaoPaulo().slice(0, 4));
  const parsedYear = Number(sp.year);
  const year =
    Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100
      ? parsedYear
      : currentYear;
  const status = (HEALTH_CAMPAIGN_STATUSES as readonly string[]).includes(sp.status ?? "")
    ? (sp.status as HealthCampaignStatus)
    : undefined;
  const result = await listHealthCampaignsAction(id, {
    year,
    status,
    pageSize: PAGE_SIZE_MAX,
  });
  const base = `/companies/${id}/health-campaigns`;
  const href = (y: number, s?: string) => `${base}?year=${y}${s ? `&status=${s}` : ""}`;
  const rows = result.ok ? result.data.rows : [];
  const byMonth = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = campaignMonthLabel(row.periodStart);
    byMonth.set(key, [...(byMonth.get(key) ?? []), row]);
  }

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Campanhas de saúde — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/pcmso`}
        description="Plano anual de campanhas e ações de saúde da empresa: tema, período, público-alvo, responsável e registro da realização. Entram no PCMSO do ciclo."
        action={
          <PrimaryLink href={`${base}/new?year=${year}`}>Nova campanha</PrimaryLink>
        }
      />
      <p role="note" className="text-text-subtle text-xs">
        {HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE}
      </p>
      <p className="text-sm">
        <Link href={`/companies/${id}/pcmso-action-schedule`} className="underline">
          Cronograma anual de ações do PCMSO
        </Link>{" "}
        <span className="text-text-subtle">
          — vincule as campanhas às ações do ciclo para acompanhar o programado ×
          realizado.
        </span>
      </p>

      <nav aria-label="Filtros" className="flex flex-wrap items-center gap-3 text-sm">
        <Link href={href(year - 1, status)} className="underline">
          ← {year - 1}
        </Link>
        <strong className="text-text">{year}</strong>
        <Link href={href(year + 1, status)} className="underline">
          {year + 1} →
        </Link>
        <span className="text-text-subtle">·</span>
        <Link
          href={href(year)}
          className={status ? "underline" : "font-semibold"}
          aria-current={status ? undefined : "page"}
        >
          Todas
        </Link>
        {HEALTH_CAMPAIGN_STATUSES.map((s) => (
          <Link
            key={s}
            href={href(year, s)}
            className={status === s ? "font-semibold" : "underline"}
            aria-current={status === s ? "page" : undefined}
          >
            {HEALTH_CAMPAIGN_STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>

      <section className="glass-card flex flex-col gap-4 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Campanhas de {year}</h2>
        {!result.ok ? (
          <SectionLoadError what="as campanhas de saúde" retryHref={href(year, status)} />
        ) : rows.length === 0 ? (
          <p className="text-text-subtle">
            Nenhuma campanha {status ? `"${HEALTH_CAMPAIGN_STATUS_LABELS[status]}" ` : ""}
            em {year}. Planeje uma campanha própria ou use as sugestões do catálogo
            abaixo.
          </p>
        ) : (
          [...byMonth.entries()].map(([month, list]) => (
            <div key={month} className="flex flex-col gap-2">
              <h3 className="text-text-subtle font-mono text-[11px] tracking-[0.14em] uppercase">
                {month}
              </h3>
              <ul className="flex flex-col gap-2">
                {list.map((c) => (
                  <li
                    key={c.id}
                    className="rounded-field flex flex-col gap-1 border border-white/60 bg-white/40 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex flex-col gap-0.5">
                      <Link
                        href={`${base}/${c.id}`}
                        className="text-text font-semibold underline"
                      >
                        {c.theme}
                      </Link>
                      <span className="text-text-muted">
                        {formatCampaignPeriod(c.periodStart, c.periodEnd)} · público:{" "}
                        {c.targetAudience} · responsável: {c.responsibleName}
                      </span>
                      <span className="text-text-subtle text-xs">
                        {healthCampaignOriginLabel(c.catalogCode)}
                        {c.status === "done" && c.performedOn
                          ? ` · realizada em ${formatCampaignPeriod(c.performedOn, c.performedOn)}`
                          : ""}
                      </span>
                    </div>
                    <StatusBadge
                      tone={HEALTH_CAMPAIGN_STATUS_TONES[c.status]}
                      label={HEALTH_CAMPAIGN_STATUS_LABELS[c.status]}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <section className="glass-card flex flex-col gap-3 rounded-xl p-5">
        <h2 className="text-text text-base font-semibold">
          Sugerir a partir do catálogo
        </h2>
        <CatalogSuggestForm
          companyId={id}
          defaultYear={year}
          existingCodes={rows.map((r) => r.catalogCode).filter((c): c is string => !!c)}
        />
      </section>
    </div>
  );
}
