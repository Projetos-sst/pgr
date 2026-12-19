import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getCurrentRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { getGesAnalysisQueueAction } from "@/shared/server/actions/pgr/risk-analysis-queue";
import { getRiskMethodologyAction } from "@/shared/server/actions/pgr/risk-methodology";
import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import type {
  AiQuotaEstimate,
  RiskAnalysisQueueItem,
} from "@/shared/domains/pgr/risk-analysis-queue";

import { PageHeader } from "../../../_ui/list";
import { AnalyzeWizard } from "./_components/analyze-wizard";
import {
  analysisSavedMessage,
  currentQueueIndex,
  measuresSavedMessage,
  nextQueueId,
  parseSavedStep,
  riskTitle,
  type SavedStep,
} from "./_components/queue-navigation";
import { QueueEmptyState } from "./_components/queue-empty-state";
import { QuotaNotice } from "./_components/quota-notice";

export const dynamic = "force-dynamic";

export default async function AnalyzeGesRisksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ risk?: string; saved?: string; prev?: string; auto?: string }>;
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
  const nextId = item ? nextQueueId(queue, index) : null;
  const savedStep = parseSavedStep(sp.saved);
  const notice =
    savedStep && sp.prev ? await savedNotice(savedStep, sp.prev, item) : null;
  const autoMeasures =
    sp.auto === "1" && item?.step === "measures" && sp.prev === item.id;

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={`/ges/${gesId}/edit`}
        backLabel="Sair e continuar depois"
        title="Analisar riscos do GES"
        description={
          item
            ? `${gesName} · ${remainingLabel(queue.length)} · o que você confirma já fica salvo`
            : gesName
        }
      />
      {item ? (
        <>
          <QuotaNotice quota={quota} />
          <CurrentRisk
            gesId={gesId}
            item={item}
            nextId={nextId}
            notice={notice}
            autoMeasures={autoMeasures}
            quota={quota}
          />
        </>
      ) : (
        <QueueEmptyState gesId={gesId} finished={notice !== null} />
      )}
    </div>
  );
}

async function CurrentRisk({
  gesId,
  item,
  nextId,
  notice,
  autoMeasures,
  quota,
}: {
  gesId: string;
  item: RiskAnalysisQueueItem;
  nextId: string | null;
  notice: string | null;
  autoMeasures: boolean;
  quota: AiQuotaEstimate;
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
      notice={notice}
      autoMeasures={autoMeasures}
      quota={quota}
      bands={methodology.classificationBands}
      configured={methodology.configured}
      today={new Date().toISOString().slice(0, 10)}
    />
  );
}

function remainingLabel(count: number): string {
  return count === 1 ? "Falta 1 risco" : `Faltam ${count} riscos`;
}

async function savedNotice(
  step: SavedStep,
  prevId: string,
  current: RiskAnalysisQueueItem | undefined,
): Promise<string | null> {
  const prevResult = await getRiskAction(prevId);
  if (!prevResult.ok) return null;
  const title = riskTitle(prevResult.data.hazard, prevResult.data.description);
  if (step === "measures") {
    const nextTitle = current ? riskTitle(current.hazard, current.description) : null;
    return measuresSavedMessage(title, nextTitle);
  }
  const assessmentResult = await getCurrentRiskAssessmentAction(prevId);
  const result = assessmentResult.ok ? (assessmentResult.data?.result ?? null) : null;
  return analysisSavedMessage(title, result);
}
