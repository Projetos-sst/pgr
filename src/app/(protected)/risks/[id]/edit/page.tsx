import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getRiskAction } from "@/shared/server/actions/pgr/risks";
import { getGesAction } from "@/shared/server/actions/pgr/ges";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../../_ui/list";
import { pgrIdFromReturnTo, returnLabel } from "../../../_ui/return-to";
import { safeReturnTo } from "../../../_ui/safe-return-to";
import { RiskForm, type RiskFormInitial } from "../../_components/risk-form";
import { DeleteRisk } from "../../_components/delete-risk";
import { EpiRiscoSection } from "../_components/epi-risco-section";
import { OptionsLoadError } from "../../../_ui/options-load-error";

export const dynamic = "force-dynamic";

export default async function EditRiskPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const returnTo = safeReturnTo((await searchParams).returnTo);
  const [riskResult, companyOptions] = await Promise.all([
    getRiskAction(id),
    listCompanyOptionsAction("pgr"),
  ]);
  if (!riskResult.ok) notFound();
  const risk = riskResult.data;
  const companies = companyOptions.ok ? companyOptions.data : [];

  const ges = await getGesAction(risk.gesId);
  const initial: RiskFormInitial = {
    companyId: ges.ok ? ges.data.ges.companyId : undefined,
    workUnitId: ges.ok ? ges.data.ges.workUnitId : undefined,
    gesId: risk.gesId,
    agentType: risk.agentType,
    hazard: risk.hazard,
    description: risk.description,
    sources: risk.sources,
    propagation: risk.propagation,
    exposureTime: risk.exposureTime,
    possibleInjuries: risk.possibleInjuries,
    noxiousAgentCode: risk.noxiousAgentCode,
    measurementUnit: risk.measurementUnit,
    concentrationIntensity: risk.concentrationIntensity,
  };

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={returnTo ?? "/risks"}
        backLabel={returnLabel(returnTo, "Voltar")}
        title="Editar risco"
        description="Detalhe e edição do risco do GES."
        action={
          <DeleteRisk
            id={risk.id}
            redirectTo={returnTo ?? "/risks"}
            hasLabel
            pgrId={pgrIdFromReturnTo(returnTo)}
            buttonLabel="Excluir risco"
          />
        }
      />
      <OptionsLoadError results={[["as empresas", companyOptions]]} />
      <RiskForm
        companies={companies}
        riskId={risk.id}
        initial={initial}
        returnTo={returnTo}
      />
      <EpiRiscoSection riskId={risk.id} />
    </div>
  );
}
