import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listWorkPermitCompanyOptionsAction } from "@/shared/server/actions/work-permits/work-permits";

import { PageHeader } from "../../_ui/list";
import { PermitForm } from "../_components/permit-form";
import { OptionsLoadError } from "../../_ui/options-load-error";

export const dynamic = "force-dynamic";

export default async function NovaPermissaoTrabalhoPage() {
  await requireOfficeStaffPage();
  const companiesResult = await listWorkPermitCompanyOptionsAction();
  const companies = companiesResult.ok ? companiesResult.data : [];

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader backHref="/work-permits" title="Nova permissão de trabalho" />
      <OptionsLoadError results={[["as empresas", companiesResult]]} />
      <PermitForm companies={companies} />
      <Link href="/work-permits" className="text-text-subtle text-sm hover:underline">
        ← Voltar
      </Link>
    </div>
  );
}
