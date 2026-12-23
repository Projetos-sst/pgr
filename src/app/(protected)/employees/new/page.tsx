import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../_ui/list";
import { OnboardingTip } from "../../_components/onboarding-tip";
import { EmployeeForm } from "../_components/employee-form";
import { EmployeeIcon } from "../_components/employee-icon";
import { OptionsLoadError } from "../../_ui/options-load-error";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ companyId?: string; onboarding?: string }>;

export default async function NewEmployeePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const [result, sp] = await Promise.all([listCompanyOptionsAction(), searchParams]);
  const companies = result.ok ? result.data : [];
  // `?companyId=` (da Trilha de Sucesso) só pré-seleciona empresa que a sessão já enxerga.
  const initialCompanyId = companies.some((c) => c.id === sp.companyId)
    ? sp.companyId
    : undefined;
  return (
    <div className="animate-fade-slide-up mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-5 py-7 sm:px-[30px] sm:pb-10">
      <PageHeader
        title="Novo funcionário"
        description="Cadastro de colaborador vinculado a função e GES"
        icon={<EmployeeIcon />}
        backHref="/employees"
        backLabel="Voltar para funcionários"
      />
      <OnboardingTip stepKey="employees" show={sp.onboarding === "1"} />
      <OptionsLoadError results={[["as empresas", result]]} />
      <EmployeeForm
        companies={companies}
        initialCompanyId={initialCompanyId}
        onboarding={sp.onboarding === "1"}
      />
    </div>
  );
}
