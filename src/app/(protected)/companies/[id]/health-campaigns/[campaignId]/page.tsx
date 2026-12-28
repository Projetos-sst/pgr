import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { formatInstantDateTime } from "@/shared/dates";
import { getHealthCampaignCatalogEntry } from "@/shared/domains/medicine/health-campaign-catalog";
import {
  formatCampaignPeriod,
  HEALTH_CAMPAIGN_STATUS_LABELS,
  HEALTH_CAMPAIGN_STATUS_TONES,
  healthCampaignOriginLabel,
  type HealthCampaignStatus,
} from "@/shared/domains/medicine/health-campaigns";
import {
  getHealthCampaignAction,
  healthCampaignHistoryAction,
  healthCampaignResponsibleOptionsAction,
} from "@/shared/server/actions/medicine/health-campaigns";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../../../_ui/list";
import { SectionLoadError } from "../../../../_ui/section-load-error";
import { StatusBadge } from "../../../../_ui/status-badge";
import { CampaignForm } from "../_components/campaign-form";
import { DeleteCampaignButton } from "../_components/delete-campaign-button";
import { ExecutionForm } from "../_components/execution-form";

export const dynamic = "force-dynamic";

const EVENT_LABELS: Record<string, string> = {
  created: "Campanha planejada",
  updated: "Campanha alterada",
  status_changed: "Situação alterada",
  deleted: "Campanha excluída",
};

const statusLabel = (value: string | null) =>
  value ? (HEALTH_CAMPAIGN_STATUS_LABELS[value as HealthCampaignStatus] ?? value) : "—";

/**
 * Campanha de saúde (NOB-108): edição dos campos do planejamento, registro da realização,
 * histórico só inclusão e exclusão (só planejada; as demais são canceladas pela situação).
 */
export default async function HealthCampaignPage({
  params,
}: {
  params: Promise<{ id: string; campaignId: string }>;
}) {
  await requireOfficeStaffPage();
  const { id, campaignId } = await params;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const campaign = await getHealthCampaignAction(id, campaignId);
  if (!campaign.ok) {
    if (campaign.error.code === "NOT_FOUND" || campaign.error.code === "VALIDATION")
      notFound();
    return (
      <div className="flex flex-col gap-3 p-6">
        <p role="alert">{campaign.error.message}</p>
      </div>
    );
  }
  const c = campaign.data;
  const [history, accounts] = await Promise.all([
    healthCampaignHistoryAction(id, campaignId),
    healthCampaignResponsibleOptionsAction(id),
  ]);
  const entry = c.catalogCode ? getHealthCampaignCatalogEntry(c.catalogCode) : null;
  const base = `/companies/${id}/health-campaigns`;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={c.theme}
        backHref={`${base}?year=${c.referenceYear}`}
        description={`${company.data.razaoSocial} · ${formatCampaignPeriod(c.periodStart, c.periodEnd)}`}
        action={
          c.status === "planned" ? (
            <DeleteCampaignButton companyId={id} campaignId={c.id} />
          ) : undefined
        }
      />
      <section className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge
            tone={HEALTH_CAMPAIGN_STATUS_TONES[c.status]}
            label={HEALTH_CAMPAIGN_STATUS_LABELS[c.status]}
          />
          <span className="text-text-muted">
            {healthCampaignOriginLabel(c.catalogCode)}
          </span>
          {entry ? (
            <a
              href={entry.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs underline"
            >
              fonte oficial
            </a>
          ) : null}
        </div>
        {c.status === "done" ? (
          <p className="text-text-muted">
            Realizada em {formatCampaignPeriod(c.performedOn!, c.performedOn!)}
            {c.participantsCount != null
              ? ` · ${c.participantsCount} participante(s)`
              : ""}
            : {c.executionRecord}
          </p>
        ) : null}
        {c.status !== "planned" ? (
          <p className="text-text-subtle text-xs">
            {c.status === "done"
              ? "Campanha realizada é final: a situação não muda e não é excluída. O registro da realização só é corrigido pelo formulário de correção abaixo."
              : 'Campanha iniciada ou cancelada não é excluída: fica no plano e no histórico. Para desistir, mude a situação para "Cancelada"; cancelada só volta a "Planejada".'}
          </p>
        ) : null}
      </section>

      <CampaignForm
        companyId={id}
        campaignId={c.id}
        defaultYear={c.referenceYear}
        responsibleOptions={accounts.ok ? accounts.data : []}
        initial={{
          catalogCode: c.catalogCode,
          theme: c.theme,
          periodStart: c.periodStart,
          periodEnd: c.periodEnd,
          targetAudience: c.targetAudience,
          responsibleName: c.responsibleName,
          responsibleUserId: c.responsibleUserId,
          status: c.status,
          objective: c.objective,
          goal: c.goal,
          indicator: c.indicator,
          notes: c.notes,
          performedOn: c.performedOn,
          executionRecord: c.executionRecord,
          participantsCount: c.participantsCount,
          evidencePath: c.evidencePath,
        }}
      />

      {c.status === "cancelled" ? (
        <p className="text-text-subtle text-sm">
          Campanha cancelada: para registrar a realização, volte a situação para
          &quot;Planejada&quot; ou &quot;Em andamento&quot;.
        </p>
      ) : (
        <ExecutionForm
          companyId={id}
          campaignId={c.id}
          correction={c.status === "done"}
          initial={{
            performedOn: c.performedOn,
            executionRecord: c.executionRecord,
            participantsCount: c.participantsCount,
            evidencePath: c.evidencePath,
          }}
        />
      )}

      <section className="glass-card flex flex-col gap-2 rounded-xl p-5 text-sm">
        <h2 className="text-text text-base font-semibold">Histórico</h2>
        {!history.ok ? (
          <SectionLoadError
            what="o histórico da campanha"
            retryHref={`${base}/${c.id}`}
          />
        ) : (
          <ul className="text-text-subtle list-disc pl-5">
            {history.data.map((event) => (
              <li key={event.id}>
                {formatInstantDateTime(event.occurredAt)} ·{" "}
                {EVENT_LABELS[event.eventType] ?? event.eventType}
                {event.eventType === "status_changed"
                  ? `: ${statusLabel(event.fromStatus)} → ${statusLabel(event.toStatus)}`
                  : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
