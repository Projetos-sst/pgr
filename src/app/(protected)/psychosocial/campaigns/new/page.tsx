import Link from "next/link";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCampaignOptionsAction } from "@/shared/server/actions/psychosocial/campaigns";

import { PageHeader } from "../../../_ui/list";
import { CampaignForm } from "../_components/campaign-form";
import { OptionsLoadError } from "../../../_ui/options-load-error";

export const dynamic = "force-dynamic";

export default async function NovaCampanhaPage() {
  await requireOfficeStaffPage();
  const optionsResult = await listCampaignOptionsAction();
  const companies = optionsResult.ok ? optionsResult.data.companies : [];

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref="/psychosocial/campaigns"
        title="Nova campanha psicossocial"
        description="Aba Informações — depois monte o questionário na aba Perguntas."
      />
      <OptionsLoadError results={[["as empresas", optionsResult]]} />
      <CampaignForm companies={companies} initialWorkUnits={[]} />
      <Link
        href="/psychosocial/campaigns"
        className="text-text-subtle text-sm hover:underline"
      >
        ← Voltar
      </Link>
    </div>
  );
}
