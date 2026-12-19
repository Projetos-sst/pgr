import { notFound } from "next/navigation";

import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  getClinicAction,
  getClinicDependentsAction,
} from "@/shared/server/actions/medicine/clinics";

import { PageHeader } from "../../../_ui/list";
import { ClinicForm } from "../../_components/clinic-form";
import { ClinicIcon } from "../../_components/clinic-icon";

export const dynamic = "force-dynamic";

export default async function EditClinicPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOfficeStaffPage();
  const { id } = await params;
  const [result, dependents] = await Promise.all([
    getClinicAction(id),
    getClinicDependentsAction(id),
  ]);
  if (!result.ok) notFound();
  const c = result.data;
  const inUse = dependents.ok ? dependents.data.examPlanItems : 0;

  return (
    <div className="mx-auto flex w-full max-w-[940px] flex-col gap-[22px] px-[30px] pt-7 pb-10">
      <PageHeader
        backHref="/clinics"
        icon={<ClinicIcon />}
        title="Editar clínica"
        description={c.name}
      />
      {inUse ? (
        <p role="note" className="text-sm text-amber-900">
          Indicada em {inUse} exame(s) de plano de exames. Para deixar de usar, inative o
          cadastro; a exclusão é recusada enquanto houver indicação.
        </p>
      ) : null}
      <ClinicForm
        id={c.id}
        initial={{
          name: c.name,
          cnpj: c.cnpj,
          address: {
            zipCode: c.zipCode ?? "",
            street: c.street ?? "",
            number: c.number ?? "",
            complement: c.complement ?? "",
            district: c.district ?? "",
            city: c.city ?? "",
            state: c.state ?? "",
          },
          phone: c.phone,
          email: c.email,
          contactName: c.contactName,
          notes: c.notes,
          status: c.status,
        }}
      />
    </div>
  );
}
