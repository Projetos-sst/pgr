"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { CancelLink } from "@/app/(protected)/_ui/form";
import { SecondaryLink } from "@/app/(protected)/_ui/list";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import type { Risk, RiskAssessment } from "@/shared/domains/pgr/control-measure";
import type { ClassificationBand } from "@/shared/domains/pgr/risk-assessment";
import { isNr09EligibleAgent } from "@/shared/domains/pgr/nr09";
import type {
  AiQuotaEstimate,
  RiskAnalysisQueueItem,
} from "@/shared/domains/pgr/risk-analysis-queue";

import { AssessmentForm } from "../../../../risks/[id]/assessments/_components/assessment-form";
import { RiskContext } from "../../../../risks/[id]/control-measures/_components/risk-context";
import { SuggestMeasuresSection } from "../../../../risks/[id]/control-measures/_components/suggest-measures-section";
import {
  afterAnalysisHref,
  afterMeasuresHref,
  manualMeasureHref,
  skipTarget,
  withoutAutoHref,
} from "./queue-navigation";
import { RiskAnalysisContext, RiskIdentityStrip } from "./risk-identity";

export type AnalyzeWizardProps = {
  gesId: string;
  item: RiskAnalysisQueueItem;
  risk: Risk;
  assessment: RiskAssessment | null;
  nextId: string | null;
  notice: string | null;
  autoMeasures: boolean;
  quota: AiQuotaEstimate;
  bands: ClassificationBand[];
  configured: boolean;
  today: string;
  returnTo?: string | null;
};

export function AnalyzeWizard(props: AnalyzeWizardProps) {
  const { item } = props;
  const stepKey = `${item.id}-${item.step}`;
  if (item.step === "analysis") return <AnalysisStep key={stepKey} {...props} />;
  return <MeasuresStep key={stepKey} {...props} />;
}

function SavedNotice({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <p role="status" className="text-sm font-medium text-green-700">
      {message}
    </p>
  );
}

type ExitProps = { gesId: string; nextId: string | null; returnTo: string | null };

function SkipOrExit({ gesId, nextId, returnTo }: ExitProps) {
  const target = skipTarget(gesId, nextId, returnTo);
  return <SecondaryLink href={target.href}>{target.label}</SecondaryLink>;
}

function SkipOrExitFormLink({ gesId, nextId, returnTo }: ExitProps) {
  const target = skipTarget(gesId, nextId, returnTo);
  return <CancelLink href={target.href} label={target.label} />;
}

function AnalysisStep({
  gesId,
  item,
  risk,
  nextId,
  notice,
  bands,
  configured,
  today,
  returnTo = null,
}: AnalyzeWizardProps) {
  const router = useRouter();

  function handleSaved() {
    router.push(afterAnalysisHref(gesId, item.id, returnTo));
  }

  return (
    <div className="flex flex-col gap-[22px]">
      <SavedNotice message={notice} />
      <RiskIdentityStrip risk={risk} step="analysis" />
      <RiskAnalysisContext risk={risk} />
      <AssessmentForm
        riskId={item.id}
        bands={bands}
        configured={configured}
        initial={{ assessedAt: today }}
        nr09Eligible={isNr09EligibleAgent(risk.agentType)}
        onSaved={handleSaved}
        submitLabel="Salvar e seguir"
        secondaryAction={
          <SkipOrExitFormLink gesId={gesId} nextId={nextId} returnTo={returnTo} />
        }
      />
    </div>
  );
}

function MeasuresStep({
  gesId,
  item,
  risk,
  assessment,
  nextId,
  notice,
  autoMeasures,
  quota,
  returnTo = null,
}: AnalyzeWizardProps) {
  const router = useRouter();
  const measuresQuota = quota.find((entry) => entry.kind === AI_CONTROL_MEASURE_KIND);
  const autoOpen = autoMeasures && measuresQuota?.remaining !== 0;

  useEffect(() => {
    if (autoMeasures) router.replace(withoutAutoHref(gesId, item.id, returnTo));
  }, [autoMeasures, gesId, item.id, returnTo, router]);

  function handleSaved() {
    router.push(afterMeasuresHref(gesId, item.id, nextId, returnTo));
  }

  return (
    <div className="flex flex-col gap-[22px]">
      <SavedNotice message={notice} />
      <RiskIdentityStrip risk={risk} step="measures" />
      <RiskContext risk={risk} assessment={assessment} />
      <SuggestMeasuresSection
        key={item.id}
        riskId={item.id}
        autoOpen={autoOpen}
        onSaved={handleSaved}
      />
      <div className="flex flex-wrap items-center gap-3">
        <SecondaryLink href={manualMeasureHref(gesId, item.id, returnTo)}>
          Cadastrar medida à mão
        </SecondaryLink>
        <SkipOrExit gesId={gesId} nextId={nextId} returnTo={returnTo} />
      </div>
    </div>
  );
}
