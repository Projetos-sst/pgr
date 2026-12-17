import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listSafetyCompanyOptionsAction } from "@/shared/server/actions/inspections/safety-inspections";

import { PageHeader } from "../../_ui/list";
import { HeaderForm } from "../_components/header-form";
import { OptionsLoadError } from "../../_ui/options-load-error";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ companyId?: string }>;

export default async function NovaInspecaoSegurancaPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const [companiesResult, sp] = await Promise.all([
    listSafetyCompanyOptionsAction(),
    searchParams,
  ]);
  const companies = companiesResult.ok ? companiesResult.data : [];
  // `?companyId=` (da Trilha de Sucesso) só pré-seleciona empresa que a sessão já enxerga.
  const initialCompanyId = companies.some((c) => c.value === sp.companyId)
    ? sp.companyId
    : undefined;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref="/safety-inspections"
        title="Nova inspeção de segurança"
        description="Passo 1 de 2 — cabeçalho (categoria, área, empresa)."
      />
      <OptionsLoadError results={[["as empresas", companiesResult]]} />
      <HeaderForm companies={companies} initialCompanyId={initialCompanyId} />
      <Link
        href="/safety-inspections"
        className="text-text-subtle text-sm hover:underline"
      >
        ← Voltar
      </Link>
    </div>
  );
}
