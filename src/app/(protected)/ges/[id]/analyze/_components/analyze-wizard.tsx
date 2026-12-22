"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { CancelLink } from "@/app/(protected)/_ui/form";
import { SecondaryLink } from "@/app/(protected)/_ui/list";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import {
  controlLevelLabel,
  type ControlMeasure,
  type Risk,
  type RiskAssessment,
} from "@/shared/domains/pgr/control-measure";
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
  completeMeasureHref,
  manualMeasureHref,
  skipTarget,
  withoutAutoHref,
} from "./queue-navigation";
import { RiskAnalysisContext, RiskIdentityStrip } from "./risk-identity";

export type IncompleteMeasure = Pick<
  ControlMeasure,
  "id" | "controlLevel" | "actionWhat" | "actionResponsible" | "actionDeadline"
>;

export type AnalyzeWizardProps = {
  gesId: string;
  item: RiskAnalysisQueueItem;
  risk: Risk;
  assessment: RiskAssessment | null;
  incompleteMeasures?: IncompleteMeasure[];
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

function IncompleteMeasuresBlock({
  gesId,
  riskId,
  measures,
  returnTo,
}: {
  gesId: string;
  riskId: string;
  measures: IncompleteMeasure[];
  returnTo: string | null;
}) {
  if (measures.length === 0) return null;
  return (
    <section className="glass-panel flex flex-col gap-3 rounded-2xl p-4">
      <h3 className="text-text text-sm font-bold">Medidas que faltam completar</h3>
      <p className="text-text-muted text-xs">
        A IA pgr-e não preenche o responsável; o prazo vem do padrão do sistema. Complete
        estas medidas aqui e use a IA só para medidas novas.
      </p>
      <ul className="flex flex-col gap-2">
        {measures.map((measure) => (
          <li
            key={measure.id}
            className="flex flex-wrap items-center justify-between gap-3 text-sm"
          >
            <span className="flex flex-col gap-0.5">
              <span>{measureLabel(measure)}</span>
              <span className="text-text-muted text-xs">
                {missingFieldsLabel(measure)}
              </span>
            </span>
            <SecondaryLink
              href={completeMeasureHref(gesId, riskId, measure.id, returnTo)}
              isCompact
            >
              Completar medida
            </SecondaryLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

function missingFieldsLabel(measure: IncompleteMeasure): string {
  if (!measure.actionResponsible && !measure.actionDeadline)
    return "Falta responsável e prazo";
  return measure.actionResponsible ? "Falta prazo" : "Falta responsável";
}

function measureLabel(measure: IncompleteMeasure): string {
  const level = controlLevelLabel(measure.controlLevel);
  const what = measure.actionWhat?.trim();
  return what ? `${level}: ${what}` : level;
}

function MeasuresStep({
  gesId,
  item,
  risk,
  assessment,
  incompleteMeasures = [],
  nextId,
  notice,
  autoMeasures,
  quota,
  returnTo = null,
}: AnalyzeWizardProps) {
  const router = useRouter();
  const measuresQuota = quota.find((entry) => entry.kind === AI_CONTROL_MEASURE_KIND);
  const autoOpen =
    autoMeasures && measuresQuota?.remaining !== 0 && incompleteMeasures.length === 0;

  useEffect(() => {
    if (autoMeasures) router.replace(withoutAutoHref(gesId, item.id, returnTo));
  }, [autoMeasures, gesId, item.id, returnTo, router]);

  function handleSaved() {
    const target = incompleteMeasures.length > 0 ? item.id : nextId;
    router.push(afterMeasuresHref(gesId, item.id, target, returnTo));
  }

  return (
    <div className="flex flex-col gap-[22px]">
      <SavedNotice message={notice} />
      <RiskIdentityStrip risk={risk} step="measures" />
      <RiskContext risk={risk} assessment={assessment} />
      <IncompleteMeasuresBlock
        gesId={gesId}
        riskId={item.id}
        measures={incompleteMeasures}
        returnTo={returnTo}
      />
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
