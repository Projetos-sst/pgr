import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import { todayInSaoPaulo } from "@/shared/dates";
import { suggestMeasureDeadline } from "@/shared/domains/pgr/control-measure-deadline";
import { riskClassificationSchema } from "@/shared/domains/pgr/methodology";
import { getCurrentRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { getControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";

import { PageHeader } from "../../../../../_ui/list";
import { ListErrorState } from "../../../../../_ui/list-error-state";
import { returnLabel, withReturnTo } from "../../../../../_ui/return-to";
import { safeReturnTo } from "../../../../../_ui/safe-return-to";
import { ControlMeasureForm } from "../../_components/control-measure-form";
import { RiskContext } from "../../_components/risk-context";

export const dynamic = "force-dynamic";

export default async function EditControlMeasurePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; measureId: string }>;
  searchParams: Promise<{ returnTo?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id: riskId, measureId } = await params;
  const returnTo = safeReturnTo((await searchParams).returnTo);

  const measureResult = await getControlMeasureAction(measureId);
  if (!measureResult.ok) notFound();
  const measure = measureResult.data;

  const riskResult = await getRiskAction(riskId);
  if (!riskResult.ok) notFound();

  // Empresa do risco (pelo GES): as sugestões de responsável vêm da busca no servidor, só
  // dessa empresa (resíduo F7; antes eram os 100 primeiros funcionários do escritório).
  const gesResult = await getGesAction(riskResult.data.gesId);
  const companyId = gesResult.ok ? gesResult.data.ges.companyId : null;
  const assessmentResult = await getCurrentRiskAssessmentAction(riskId);
  const currentAssessment = assessmentResult.ok ? assessmentResult.data : null;
  // `result` é texto no banco: só vale como classificação se for um valor conhecido.
  const riskClassification =
    riskClassificationSchema.safeParse(currentAssessment?.result).data ?? null;

  // P2-E (auditoria final): sem a avaliação vigente, a classificação viraria `null` e o prazo
  // sugerido e as exigências do risco moderado+ sumiriam calados. Falha de leitura ≠ "sem
  // avaliação": o formulário não abre e a página oferece tentar de novo.
  if (!assessmentResult.ok) {
    return (
      <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
        <PageHeader
          backHref={returnTo ?? `/risks/${riskId}`}
          backLabel={returnLabel(returnTo, "Voltar")}
          title="Editar medida de controle"
          description={riskResult.data.description}
        />
        <ListErrorState
          title="Não foi possível carregar a avaliação vigente do risco"
          description="A classificação do risco define o prazo sugerido e o que a medida exige. Tente de novo antes de registrar a medida."
          code={assessmentResult.error.code}
          retryHref={withReturnTo(
            `/risks/${riskId}/control-measures/${measureId}/edit`,
            returnTo,
          )}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={returnTo ?? `/risks/${riskId}`}
        backLabel={returnLabel(returnTo, "Voltar")}
        title="Editar medida de controle"
        description={riskResult.data.description}
      />
      <RiskContext risk={riskResult.data} assessment={currentAssessment} />
      <ControlMeasureForm
        riskId={riskId}
        companyId={companyId}
        measureId={measure.id}
        lockLevel
        returnTo={returnTo}
        riskClassification={riskClassification}
        suggestedDeadline={suggestMeasureDeadline(riskClassification, todayInSaoPaulo())}
        initial={{
          controlLevel: measure.controlLevel,
          applicable: measure.applicable,
          status: measure.status,
          justification: measure.justification,
          monitoring: measure.monitoring,
          actionWhat: measure.actionWhat,
          actionWhy: measure.actionWhy,
          actionHow: measure.actionHow,
          actionTracking: measure.actionTracking,
          actionMeasurement: measure.actionMeasurement,
          actionResponsible: measure.actionResponsible,
          actionDeadline: measure.actionDeadline,
          actionCost: measure.actionCost,
          deadlineJustification: measure.deadlineJustification,
          deadlineChangedAt: measure.deadlineChangedAt,
        }}
      />
    </div>
  );
}
