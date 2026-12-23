import { requireOfficeStaffPage } from "@/shared/auth/page-guards";

import { PageHeader } from "../../_ui/list";
import { ClinicForm } from "../_components/clinic-form";
import { ClinicIcon } from "../_components/clinic-icon";

export const dynamic = "force-dynamic";

export default async function NewClinicPage() {
  await requireOfficeStaffPage();
  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref="/clinics"
        icon={<ClinicIcon />}
        title="Nova clínica"
        description="Clínica ou local que executa exames do PCMSO"
      />
      <ClinicForm />
    </div>
  );
}
