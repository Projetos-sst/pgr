import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE,
  actionCycleMonths,
  monthLabelLong,
  monthOf,
} from "@/shared/domains/medicine/action-schedule";
import { formatCampaignPeriod } from "@/shared/domains/medicine/health-campaigns";
import { PAGE_SIZE_MAX } from "@/shared/pagination";
import { listHealthCampaignsAction } from "@/shared/server/actions/medicine/health-campaigns";
import { getActionCycleAction } from "@/shared/server/actions/medicine/pcmso-action-schedule";

import { PageHeader } from "../../../../../../_ui/list";
import { SectionLoadError } from "../../../../../../_ui/section-load-error";
import { ActionForm } from "../../../_components/action-form";

export const dynamic = "force-dynamic";

/** Nova ação do ciclo (5W1H). Ciclo encerrado não recebe ação. */
export default async function NewScheduleActionPage({
  params,
}: {
  params: Promise<{ id: string; cycleId: string }>;
}) {
  await requireOfficeStaffPage();
  const { id, cycleId } = await params;
  const loaded = await getActionCycleAction(cycleId);
  if (!loaded.ok) {
    if (loaded.error.code === "NOT_FOUND") notFound();
    return (
      <p role="alert" className="text-danger px-6 py-8 text-sm font-semibold">
        {loaded.error.message}
      </p>
    );
  }
  const { cycle } = loaded.data;
  if (cycle.companyId !== id || cycle.status === "closed") notFound();
  const campaigns = await listHealthCampaignsAction(id, { pageSize: PAGE_SIZE_MAX });
  const back = `/companies/${id}/pcmso-action-schedule/${cycleId}`;
  return (
    <div className="flex flex-col gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        title="Nova ação do cronograma anual"
        backHref={back}
        description={`Ciclo ${monthLabelLong(monthOf(cycle.startMonth))} a ${monthLabelLong(monthOf(cycle.endMonth))}${
          cycle.status === "baselined"
            ? " · a ação entra marcada como incluída depois da aprovação"
            : ""
        }.`}
      />
      <p role="note" className="text-text-subtle text-xs">
        {ACTION_SCHEDULE_NO_CLINICAL_DATA_NOTICE}
      </p>
      <section className="glass-card rounded-xl p-5">
        {!campaigns.ok ? (
          <SectionLoadError
            what="as campanhas da empresa"
            retryHref={`${back}/actions/new`}
          />
        ) : (
          <ActionForm
            companyId={id}
            cycleId={cycleId}
            months={actionCycleMonths(cycle.startMonth)}
            campaigns={campaigns.data.rows
              .filter((c) => c.status !== "cancelled")
              .map((c) => ({
                id: c.id,
                label: `${c.theme} (${formatCampaignPeriod(c.periodStart, c.periodEnd)})`,
              }))}
            monthsEditable
          />
        )}
      </section>
    </div>
  );
}
