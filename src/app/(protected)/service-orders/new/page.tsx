import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { todayInSaoPaulo } from "@/shared/dates";

import { PageHeader } from "../../_ui/list";
import { OnboardingTip } from "../../_components/onboarding-tip";
import { ServiceOrderForm } from "../_components/service-order-form";

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ onboarding?: string; employeeId?: string }>;

export default async function NewServiceOrderPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  await requireOfficeStaffPage();
  // Funcionário e unidade: busca no servidor dentro do formulário (G-21, F8 · P11); o
  // `?employeeId=` continua pré-selecionando (o rótulo vem da mesma busca, por id).
  const sp = await searchParams;

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref="/service-orders"
        title="Nova Ordem de Serviço"
        description="O número é gerado automaticamente por escritório ao salvar."
      />
      <OnboardingTip stepKey="serviceOrders" show={sp.onboarding === "1"} />
      <ServiceOrderForm
        onboarding={sp.onboarding === "1"}
        initial={{
          title: "",
          osType: null,
          assignedEmployeeId: sp.employeeId ?? null,
          workUnitId: null,
          openedAt: todayInSaoPaulo(),
          dueDate: null,
          status: "open",
          items: [],
        }}
      />
    </div>
  );
}
