import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { todayInSaoPaulo } from "@/shared/dates";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getCurrentRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { getRiskMethodologyAction } from "@/shared/server/actions/pgr/risk-methodology";
import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import {
  isNr09EligibleAgent,
  measurementAssessmentInitial,
} from "@/shared/domains/pgr/nr09";

import { PageHeader } from "../../../../_ui/list";
import { returnLabel } from "../../../../_ui/return-to";
import { safeReturnTo } from "../../../../_ui/safe-return-to";
import { AssessmentForm } from "../_components/assessment-form";

export const dynamic = "force-dynamic";

export default async function NewRiskAssessmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ criterion?: string; returnTo?: string }>;
}) {
  await requireOfficeStaffPage();
  const [{ id: riskId }, sp] = await Promise.all([params, searchParams]);
  const returnTo = safeReturnTo(sp.returnTo);

  const riskResult = await getRiskAction(riskId);
  if (!riskResult.ok) notFound();

  const methodologyResult = await getRiskMethodologyAction();
  const methodology = methodologyResult.ok
    ? methodologyResult.data
    : { ...defaultRiskMethodology(), configured: false };
  const nr09Eligible = isNr09EligibleAgent(riskResult.data.agentType);
  const measurementMode = sp.criterion === "quantitative" && nr09Eligible;
  const today = todayInSaoPaulo();

  const currentResult = measurementMode
    ? await getCurrentRiskAssessmentAction(riskId)
    : null;
  const initial = measurementMode
    ? measurementAssessmentInitial(
        currentResult?.ok ? currentResult.data : null,
        today,
        riskResult.data.measurementUnit,
      )
    : { assessedAt: today };

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={returnTo ?? `/risks/${riskId}`}
        backLabel={returnLabel(returnTo, "Voltar")}
        title={measurementMode ? "Lançar medição" : "Nova avaliação"}
        description={riskResult.data.description}
      />
      {measurementMode ? (
        <p
          role="note"
          className="rounded-field border-primary/30 bg-primary/5 text-text-muted border px-3.5 py-2.5 text-[13px]"
        >
          A medição cria uma nova avaliação. A anterior continua no histórico do risco.
        </p>
      ) : null}
      <AssessmentForm
        riskId={riskId}
        bands={methodology.classificationBands}
        configured={methodology.configured}
        initial={initial}
        nr09Eligible={nr09Eligible}
        returnTo={returnTo}
        startOnMeasurement={measurementMode}
      />
    </div>
  );
}
