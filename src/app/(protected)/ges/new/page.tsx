import { z } from "zod";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../_ui/list";
import { OnboardingTip } from "../../_components/onboarding-tip";
import { GesForm } from "../_components/ges-form";
import { OptionsLoadError } from "../../_ui/options-load-error";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{
  companyId?: string;
  onboarding?: string;
  pgrId?: string;
}>;

export default async function NewGesPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const [result, sp] = await Promise.all([listCompanyOptionsAction(), searchParams]);
  const companies = result.ok ? result.data : [];
  // `?companyId=` (de volta da nova unidade de obra) só pré-seleciona empresa que a sessão
  // já enxerga.
  const initialCompanyId = companies.some((c) => c.id === sp.companyId)
    ? sp.companyId
    : undefined;
  const onboarding = sp.onboarding === "1";
  const pgrId = z.guid().safeParse(sp.pgrId).data;
  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title="Novo GES"
        description="Empresa → unidade de obra (cascata)."
        backHref={pgrId ? `/pgr/${pgrId}?tab=ges` : "/ges"}
        backLabel={pgrId ? "Voltar ao PGR" : undefined}
      />
      <OnboardingTip stepKey="ges" show={onboarding} />
      <OptionsLoadError results={[["as empresas", result]]} />
      <GesForm
        companies={companies}
        initialCompanyId={initialCompanyId}
        onboarding={onboarding}
        pgrId={pgrId}
      />
    </div>
  );
}
