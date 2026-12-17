import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { listGesOptionsAction } from "@/shared/server/actions/pgr/ges";

import { PageHeader } from "../../_ui/list";
import { safeReturnTo } from "../../_ui/safe-return-to";
import { JobRoleForm } from "../_components/job-role-form";
import { JobRoleIcon } from "../_components/job-role-icon";
import { OptionsLoadError } from "../../_ui/options-load-error";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ companyId?: string; gesId?: string; returnTo?: string }>;

export default async function NewJobRolePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const [result, gesResult, sp] = await Promise.all([
    listCompanyOptionsAction(),
    listGesOptionsAction(),
    searchParams,
  ]);
  const companies = result.ok ? result.data : [];
  const gesOptions = gesResult.ok ? gesResult.data : [];
  // Vindo da gestão de funções do GES: pré-seleciona empresa e GES só se a sessão já os
  // enxerga e o GES é da empresa — a função nova já nasce vinculada a ele.
  const initialCompanyId = companies.some((c) => c.id === sp.companyId)
    ? sp.companyId
    : undefined;
  const initialGesId = gesOptions.some(
    (g) => g.id === sp.gesId && g.companyId === initialCompanyId,
  )
    ? sp.gesId
    : undefined;
  // Vindo das funções do GES: salvar (ou cancelar) volta para lá.
  const returnTo = safeReturnTo(sp.returnTo);
  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref={returnTo ?? "/job-roles"}
        icon={<JobRoleIcon />}
        title="Nova função"
        description="Cargo ocupacional sob uma empresa"
      />
      <OptionsLoadError
        results={[
          ["as empresas", result],
          ["os GES", gesResult],
        ]}
      />
      <JobRoleForm
        companies={companies}
        gesOptions={gesOptions}
        initialCompanyId={initialCompanyId}
        initialGesId={initialGesId}
        returnTo={returnTo}
      />
    </div>
  );
}
