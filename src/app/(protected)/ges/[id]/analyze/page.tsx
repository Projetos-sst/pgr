import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getCurrentRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { listControlMeasuresAction } from "@/shared/server/actions/pgr/control-measures";
import { getGesAnalysisQueueAction } from "@/shared/server/actions/pgr/risk-analysis-queue";
import { isMeasureMissingRequiredPlanFields } from "@/shared/domains/pgr/control-measure";
import { PAGE_SIZE_MAX } from "@/shared/pagination";
import { getRiskMethodologyAction } from "@/shared/server/actions/pgr/risk-methodology";
import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import type {
  AiQuotaEstimate,
  RiskAnalysisQueueItem,
  RiskAnalysisStep,
} from "@/shared/domains/pgr/risk-analysis-queue";

import { ListErrorState } from "../../../_ui/list-error-state";
import { PageHeader } from "../../../_ui/list";
import { withReturnTo } from "../../../_ui/return-to";
import { safeReturnTo } from "../../../_ui/safe-return-to";
import { AnalyzeWizard } from "./_components/analyze-wizard";
import {
  analysisSavedMessage,
  analysisFollowUp,
  measuresSavedMessage,
  resolveWizardState,
  riskTitle,
  type WizardSearch,
} from "./_components/queue-navigation";
import { QueueEmptyState } from "./_components/queue-empty-state";
import { QuotaNotice } from "./_components/quota-notice";

export const dynamic = "force-dynamic";

export default async function AnalyzeGesRisksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WizardSearch>;
}) {
  await requireOfficeStaffPage();
  const [{ id: gesId }, sp] = await Promise.all([params, searchParams]);

  const [queueResult, gesResult] = await Promise.all([
    getGesAnalysisQueueAction(gesId),
    getGesAction(gesId),
  ]);
  if (!queueResult.ok || !gesResult.ok) {
    const error = !queueResult.ok
      ? queueResult.error
      : !gesResult.ok
        ? gesResult.error
        : undefined;
    // Só o GES inexistente ou de outro escritório é "não encontrado"; o resto é falha de leitura.
    if (!error || error.code === "NOT_FOUND" || error.code === "VALIDATION") notFound();
    return (
      <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
        <ListErrorState
          title="Não foi possível abrir a análise dos riscos deste GES"
          description="A leitura falhou. Nada foi alterado: tente novamente."
          code={error.code}
          retryHref={withReturnTo(`/ges/${gesId}/analyze`, safeReturnTo(sp.returnTo))}
        />
      </div>
    );
  }

  const { queue, quota } = queueResult.data;
  const gesName = gesResult.data.ges.name;
  const { item, nextId, saved, autoMeasures } = resolveWizardState(queue, sp);
  const notice = saved ? await savedNotice(saved.step, saved.prevId, item) : null;
  const returnTo = safeReturnTo(sp.returnTo);

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={withReturnTo(`/ges/${gesId}/edit`, returnTo)}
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
            returnTo={returnTo}
          />
        </>
      ) : (
        <QueueEmptyState gesId={gesId} finished={notice !== null} returnTo={returnTo} />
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
  returnTo,
}: {
  gesId: string;
  item: RiskAnalysisQueueItem;
  nextId: string | null;
  notice: string | null;
  autoMeasures: boolean;
  quota: AiQuotaEstimate;
  returnTo: string | null;
}) {
  const isMeasures = item.step === "measures";
  const [riskResult, methodologyResult, assessmentResult, measuresResult] =
    await Promise.all([
      getRiskAction(item.id),
      getRiskMethodologyAction(),
      isMeasures ? getCurrentRiskAssessmentAction(item.id) : null,
      isMeasures ? listControlMeasuresAction(item.id, { pageSize: PAGE_SIZE_MAX }) : null,
    ]);
  if (!riskResult.ok) notFound();

  const methodology = methodologyResult.ok
    ? methodologyResult.data
    : { ...defaultRiskMethodology(), configured: false };
  const assessment = assessmentResult?.ok ? assessmentResult.data : null;
  const incompleteMeasures = (measuresResult?.ok ? measuresResult.data.rows : []).filter(
    (measure) => isMeasureMissingRequiredPlanFields(measure, item.result),
  );

  return (
    <AnalyzeWizard
      gesId={gesId}
      item={item}
      risk={riskResult.data}
      assessment={assessment}
      incompleteMeasures={incompleteMeasures}
      nextId={nextId}
      notice={notice}
      autoMeasures={autoMeasures}
      quota={quota}
      bands={methodology.classificationBands}
      configured={methodology.configured}
      today={new Date().toISOString().slice(0, 10)}
      returnTo={returnTo}
    />
  );
}

function remainingLabel(count: number): string {
  return count === 1 ? "Falta 1 risco" : `Faltam ${count} riscos`;
}

async function savedNotice(
  step: RiskAnalysisStep,
  prevId: string,
  current: RiskAnalysisQueueItem | undefined,
): Promise<string | null> {
  const prevResult = await getRiskAction(prevId);
  if (!prevResult.ok) return null;
  const title = riskTitle(prevResult.data.hazard, prevResult.data.description);
  if (step === "measures") {
    const nextTitle = current ? riskTitle(current.hazard, current.description) : null;
    return measuresSavedMessage(title, nextTitle, current?.id === prevId);
  }
  const assessmentResult = await getCurrentRiskAssessmentAction(prevId);
  const result = assessmentResult.ok ? (assessmentResult.data?.result ?? null) : null;
  return analysisSavedMessage(title, result, analysisFollowUp(current, prevId));
}
