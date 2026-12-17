import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { medicineErrorLabel } from "@/shared/domains/medicine/error-messages";
import { STANDALONE_NO_ASO_NOTICE } from "@/shared/domains/medicine/standalone-procedures";
import { listClinicOptionsAction } from "@/shared/server/actions/medicine/clinics";

import { PageHeader } from "../../../_ui/list";
import { ListErrorState, hrefWithParams } from "../../../_ui/list-error-state";
import { HealthExamIcon } from "../../_components/health-exam-icon";
import { StandaloneProcedureForm } from "../_components/standalone-controls";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ employeeId?: string }>;

/** Novo complementar feito sem exame clínico (só trabalhadores de empresa com Medicina). */
export default async function NewStandaloneProcedurePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  const employeeId = sp.employeeId?.trim() || undefined;
  // §18: o trabalhador é buscado no servidor pelo formulário (sem lista com teto).
  const clinicsResult = await listClinicOptionsAction();

  const header = (
    <PageHeader
      backHref="/health-exams/complementares"
      icon={<HealthExamIcon />}
      title="Novo complementar sem exame clínico"
      description="Registro do exame complementar e da situação do resultado (NR-7, item 7.5.19.3)"
    />
  );

  if (!clinicsResult.ok) {
    return (
      <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
        {header}
        <ListErrorState
          code={medicineErrorLabel(clinicsResult.error.code)}
          title="Não foi possível abrir o formulário"
          description="Não carregamos as clínicas. Tente novamente."
          retryHref={hrefWithParams("/health-exams/complementares/new", { employeeId })}
        />
      </div>
    );
  }

  const clinics = clinicsResult.data.map((c) => ({ value: c.id, label: c.name }));

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      {header}
      <section className="glass-card flex max-w-2xl flex-col gap-4 rounded-[20px] p-6">
        <p className="text-text text-[13px] font-semibold">
          {STANDALONE_NO_ASO_NOTICE} Não informe o resultado: aqui ficam só a realização,
          a situação do resultado e a entrega ao trabalhador.
        </p>
        {/* O id da URL só pré-seleciona: o nome vem da busca (tenant + Medicina); se ela não o
            reconhece, o campo avisa para escolher outro, e o servidor confere o trabalhador ao
            registrar. */}
        <StandaloneProcedureForm clinics={clinics} employeeId={employeeId} />
      </section>
    </div>
  );
}
