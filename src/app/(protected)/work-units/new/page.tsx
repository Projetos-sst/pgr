import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../_ui/list";
import { safeReturnTo } from "../../_ui/safe-return-to";
import { OnboardingTip } from "../../_components/onboarding-tip";
import { WorkUnitForm } from "../_components/work-unit-form";
import { WorkUnitIcon } from "../_components/work-unit-icon";
import { OptionsLoadError } from "../../_ui/options-load-error";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  companyId?: string;
  onboarding?: string;
  returnTo?: string;
}>;

export default async function NewWorkUnitPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const [result, sp] = await Promise.all([listCompanyOptionsAction(), searchParams]);
  const companies = result.ok ? result.data : [];
  // `?companyId=` (vindo do GES) só pré-seleciona uma empresa que a sessão já enxerga.
  const initialCompanyId = companies.some((c) => c.id === sp.companyId)
    ? sp.companyId
    : undefined;
  // Vindo do GES: salvar (ou cancelar) volta para o GES, com a empresa já escolhida.
  const returnTo = safeReturnTo(sp.returnTo);
  const onboarding = sp.onboarding === "1";
  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={returnTo ?? "/work-units"}
        icon={<WorkUnitIcon />}
        title="Nova unidade de obra"
        description="Canteiro, filial ou local sob uma empresa"
      />
      <OnboardingTip stepKey="workUnits" show={onboarding} />
      <OptionsLoadError results={[["as empresas", result]]} />
      <WorkUnitForm
        companies={companies}
        initialCompanyId={initialCompanyId}
        onboarding={onboarding}
        returnTo={returnTo}
      />
    </div>
  );
}
