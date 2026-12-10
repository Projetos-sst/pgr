import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { todayInSaoPaulo } from "@/shared/dates";
import { healthCampaignResponsibleOptionsAction } from "@/shared/server/actions/medicine/health-campaigns";
import { getCompanyAction } from "@/shared/server/actions/pgr/companies";

import { PageHeader } from "../../../../_ui/list";
import { CampaignForm } from "../_components/campaign-form";

export const dynamic = "force-dynamic";

/** Nova campanha de saúde da empresa (NOB-108): própria ou a partir do catálogo de sugestões. */
export default async function NewHealthCampaignPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ year?: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const { year } = await searchParams;
  const company = await getCompanyAction(id);
  if (!company.ok) notFound();
  const accounts = await healthCampaignResponsibleOptionsAction(id);
  const parsed = Number(year);
  const defaultYear =
    Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100
      ? parsed
      : Number(todayInSaoPaulo().slice(0, 4));
  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        title={`Nova campanha de saúde — ${company.data.razaoSocial}`}
        backHref={`/companies/${id}/health-campaigns?year=${defaultYear}`}
        description="Tema, período, público-alvo e responsável. O registro da realização é feito depois, na própria campanha."
      />
      <CampaignForm
        companyId={id}
        defaultYear={defaultYear}
        responsibleOptions={accounts.ok ? accounts.data : []}
      />
    </div>
  );
}
