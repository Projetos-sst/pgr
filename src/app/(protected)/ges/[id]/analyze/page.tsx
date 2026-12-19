import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getCurrentRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { getGesAnalysisQueueAction } from "@/shared/server/actions/pgr/risk-analysis-queue";
import { getRiskMethodologyAction } from "@/shared/server/actions/pgr/risk-methodology";
import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import type { RiskAnalysisQueueItem } from "@/shared/domains/pgr/risk-analysis-queue";

import { PageHeader, SecondaryLink } from "../../../_ui/list";
import { AnalyzeWizard } from "./_components/analyze-wizard";
import { currentQueueIndex, nextQueueId } from "./_components/queue-navigation";
import { QueueEmptyState, QuotaNotice } from "./_components/quota-notice";

export const dynamic = "force-dynamic";

export default async function AnalyzeGesRisksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ risk?: string }>;
}) {
  await requireOfficeStaffPage();
  const [{ id: gesId }, sp] = await Promise.all([params, searchParams]);

  const queueResult = await getGesAnalysisQueueAction(gesId);
  if (!queueResult.ok) notFound();
  const gesResult = await getGesAction(gesId);
  if (!gesResult.ok) notFound();

  const { queue, quota } = queueResult.data;
  const gesName = gesResult.data.ges.name;
  const index = currentQueueIndex(queue, sp.risk);
  const item = queue[index];

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={`/ges/${gesId}/edit`}
        backLabel="Sair e continuar depois"
        action={
          <SecondaryLink href={`/ges/${gesId}/edit`}>
            Sair e continuar depois
          </SecondaryLink>
        }
        title="Analisar riscos do GES"
        description={item ? `${gesName} · ${remainingLabel(queue.length)}` : gesName}
      />
      {item ? (
        <>
          <QuotaNotice quota={quota} />
          <CurrentRisk gesId={gesId} item={item} nextId={nextQueueId(queue, index)} />
        </>
      ) : (
        <QueueEmptyState gesId={gesId} />
      )}
    </div>
  );
}

async function CurrentRisk({
  gesId,
  item,
  nextId,
}: {
  gesId: string;
  item: RiskAnalysisQueueItem;
  nextId: string | null;
}) {
  const riskResult = await getRiskAction(item.id);
  if (!riskResult.ok) notFound();

  const methodologyResult = await getRiskMethodologyAction();
  const methodology = methodologyResult.ok
    ? methodologyResult.data
    : { ...defaultRiskMethodology(), configured: false };
  const assessmentResult =
    item.step === "measures" ? await getCurrentRiskAssessmentAction(item.id) : null;
  const assessment = assessmentResult?.ok ? assessmentResult.data : null;

  return (
    <AnalyzeWizard
      gesId={gesId}
      item={item}
      risk={riskResult.data}
      assessment={assessment}
      nextId={nextId}
      bands={methodology.classificationBands}
      configured={methodology.configured}
      today={new Date().toISOString().slice(0, 10)}
    />
  );
}

function remainingLabel(count: number): string {
  return count === 1 ? "Falta 1 risco" : `Faltam ${count} riscos`;
}
