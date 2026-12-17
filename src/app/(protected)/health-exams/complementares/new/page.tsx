import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { medicineErrorLabel } from "@/shared/domains/medicine/error-messages";
import { STANDALONE_NO_ASO_NOTICE } from "@/shared/domains/medicine/standalone-procedures";
import { listClinicOptionsAction } from "@/shared/server/actions/medicine/clinics";
import { listEmployeesAction } from "@/shared/server/actions/pgr/employees";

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
  const [employeesResult, clinicsResult] = await Promise.all([
    listEmployeesAction({ pageSize: 200, module: "medicine" }),
    listClinicOptionsAction(),
  ]);

  const header = (
    <PageHeader
      backHref="/health-exams/complementares"
      icon={<HealthExamIcon />}
      title="Novo complementar sem exame clínico"
      description="Registro do exame complementar e da situação do resultado (NR-7, item 7.5.19.3)"
    />
  );

  if (!employeesResult.ok || !clinicsResult.ok) {
    const code = !employeesResult.ok
      ? employeesResult.error.code
      : !clinicsResult.ok
        ? clinicsResult.error.code
        : undefined;
    return (
      <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
        {header}
        <ListErrorState
          code={code ? medicineErrorLabel(code) : undefined}
          title="Não foi possível abrir o formulário"
          description="Não carregamos os trabalhadores ou as clínicas. Tente novamente."
          retryHref={hrefWithParams("/health-exams/complementares/new", { employeeId })}
        />
      </div>
    );
  }

  const employees = employeesResult.data.rows.map((e) => ({
    value: e.id,
    label: `${e.fullName} — ${e.companyName}`,
  }));
  const clinics = clinicsResult.data.map((c) => ({ value: c.id, label: c.name }));

  return (
    <div className="flex flex-col gap-[22px] px-[30px] pt-8 pb-10">
      {header}
      <section className="glass-card flex max-w-2xl flex-col gap-4 rounded-[20px] p-6">
        <p className="text-text text-[13px] font-semibold">
          {STANDALONE_NO_ASO_NOTICE} Não informe o resultado: aqui ficam só a realização,
          a situação do resultado e a entrega ao trabalhador.
        </p>
        {employees.length === 0 ? (
          <p className="text-text-muted text-[13px]">
            Nenhum trabalhador de empresa com o módulo Medicina habilitado.
          </p>
        ) : (
          <StandaloneProcedureForm
            employees={employees}
            clinics={clinics}
            employeeId={
              employees.some((e) => e.value === employeeId) ? employeeId : undefined
            }
          />
        )}
      </section>
    </div>
  );
}
