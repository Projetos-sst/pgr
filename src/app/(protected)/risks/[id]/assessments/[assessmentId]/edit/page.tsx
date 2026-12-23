import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { getRiskMethodologyAction } from "@/shared/server/actions/pgr/risk-methodology";
import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import { isNr09EligibleAgent } from "@/shared/domains/pgr/nr09";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";

import { PageHeader } from "../../../../../_ui/list";
import { returnLabel } from "../../../../../_ui/return-to";
import { safeReturnTo } from "../../../../../_ui/safe-return-to";
import { AssessmentForm } from "../../_components/assessment-form";
import { PendingValidationControl } from "../../../../../_ui/pending-validation-control";

export const dynamic = "force-dynamic";

export default async function EditRiskAssessmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; assessmentId: string }>;
  searchParams: Promise<{ returnTo?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id: riskId, assessmentId } = await params;
  const returnTo = safeReturnTo((await searchParams).returnTo);

  const result = await getRiskAssessmentAction(assessmentId);
  if (!result.ok) notFound();
  const assessment = result.data;

  const methodologyResult = await getRiskMethodologyAction();
  const methodology = methodologyResult.ok
    ? methodologyResult.data
    : { ...defaultRiskMethodology(), configured: false };

  // Elegibilidade NR-09 depende do agente do risco (#39) — a regra dura fica no servidor.
  const riskResult = await getRiskAction(riskId);
  const nr09Eligible = riskResult.ok && isNr09EligibleAgent(riskResult.data.agentType);

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={returnTo ?? `/risks/${riskId}`}
        backLabel={returnLabel(returnTo, "Voltar")}
        title="Editar avaliação"
      />
      <PendingValidationControl
        kind="assessment"
        riskId={riskId}
        id={assessment.id}
        pending={assessment.pendingValidation}
      />
      <AssessmentForm
        riskId={riskId}
        assessmentId={assessment.id}
        bands={methodology.classificationBands}
        configured={methodology.configured}
        initial={{
          criterion: assessment.criterion,
          probability: assessment.probability,
          severity: assessment.severity,
          uncertaintyDegree: assessment.uncertaintyDegree,
          toleranceLimit: assessment.toleranceLimit,
          assessedAt: assessment.assessedAt,
          evaluationMethod: assessment.evaluationMethod,
          measuredValue: assessment.measuredValue,
          measuredUnit: assessment.measuredUnit,
          toleranceLimitValue: assessment.toleranceLimitValue,
          nr09Conclusion: assessment.nr09Conclusion,
          activityInProgress: assessment.activityInProgress,
          immediateAction: assessment.immediateAction,
          immediateActionDescription: assessment.immediateActionDescription,
        }}
        nr09Eligible={nr09Eligible}
        returnTo={returnTo}
      />
    </div>
  );
}
