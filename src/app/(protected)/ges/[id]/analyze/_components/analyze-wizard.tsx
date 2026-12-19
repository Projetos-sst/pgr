"use client";

import { useRouter } from "next/navigation";

import { SecondaryLink } from "@/app/(protected)/_ui/list";
import type { Risk, RiskAssessment } from "@/shared/domains/pgr/control-measure";
import type { ClassificationBand } from "@/shared/domains/pgr/risk-assessment";
import { isNr09EligibleAgent } from "@/shared/domains/pgr/nr09";
import type { RiskAnalysisQueueItem } from "@/shared/domains/pgr/risk-analysis-queue";

import { AssessmentForm } from "../../../../risks/[id]/assessments/_components/assessment-form";
import { RiskContext } from "../../../../risks/[id]/control-measures/_components/risk-context";
import { SuggestMeasuresSection } from "../../../../risks/[id]/control-measures/_components/suggest-measures-section";
import { analyzeHref, manualMeasureHref } from "./queue-navigation";

export type AnalyzeWizardProps = {
  gesId: string;
  item: RiskAnalysisQueueItem;
  risk: Risk;
  assessment: RiskAssessment | null;
  nextId: string | null;
  bands: ClassificationBand[];
  configured: boolean;
  today: string;
};

export function AnalyzeWizard(props: AnalyzeWizardProps) {
  const { item } = props;
  const stepKey = `${item.id}-${item.step}`;
  if (item.step === "analysis") return <AnalysisStep key={stepKey} {...props} />;
  return <MeasuresStep key={stepKey} {...props} />;
}

function AnalysisStep({ item, risk, bands, configured, today }: AnalyzeWizardProps) {
  const router = useRouter();
  return (
    <AssessmentForm
      riskId={item.id}
      bands={bands}
      configured={configured}
      initial={{ assessedAt: today }}
      nr09Eligible={isNr09EligibleAgent(risk.agentType)}
      onSaved={() => router.refresh()}
    />
  );
}

function MeasuresStep({ gesId, item, risk, assessment, nextId }: AnalyzeWizardProps) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-[22px]">
      <RiskContext risk={risk} assessment={assessment} />
      <SuggestMeasuresSection
        riskId={item.id}
        autoOpen
        onSaved={() => router.refresh()}
      />
      <div className="flex flex-wrap items-center gap-3">
        <SecondaryLink href={manualMeasureHref(gesId, item.id)}>
          Cadastrar medida à mão
        </SecondaryLink>
        {nextId ? (
          <SecondaryLink href={analyzeHref(gesId, nextId)}>
            Pular este risco
          </SecondaryLink>
        ) : null}
      </div>
    </div>
  );
}
