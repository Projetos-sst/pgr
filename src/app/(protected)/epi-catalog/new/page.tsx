import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { categoryTypeSchema } from "@/shared/domains/pgr/validation";

import { PageHeader } from "../../_ui/list";
import { OnboardingTip } from "../../_components/onboarding-tip";
import { EpiCatalogForm } from "../_components/epi-catalog-form";
import { EpiIcon } from "../_components/epi-icon";
import { OptionsLoadError } from "../../_ui/options-load-error";

type SearchParams = Promise<{ companyId?: string; onboarding?: string; type?: string }>;

export default async function NewEpiCatalogPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const companiesResult = await listCompanyOptionsAction();
  const companies = companiesResult.ok ? companiesResult.data : [];
  // `?companyId=` (da Trilha de Sucesso) só pré-seleciona empresa que a sessão já enxerga.
  const initialCompanyId = companies.some((c) => c.id === sp.companyId)
    ? sp.companyId
    : undefined;
  const initialType = categoryTypeSchema.safeParse(sp.type);
  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref="/epi-catalog"
        icon={<EpiIcon />}
        title="Novo item de catálogo"
        description="Item de EPI ou de máquina/equipamento"
      />
      <OnboardingTip stepKey="epiCatalogItems" show={sp.onboarding === "1"} />
      <OptionsLoadError results={[["as empresas", companiesResult]]} />
      <EpiCatalogForm
        companies={companies}
        initialCompanyId={initialCompanyId}
        // `?type=machine` (G-24: "Cadastrar equipamento" da inspeção) pré-seleciona o tipo.
        initialType={initialType.success ? initialType.data : undefined}
      />
    </div>
  );
}
