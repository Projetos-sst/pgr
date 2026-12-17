import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { getPgrCommunicationAction } from "@/shared/server/actions/medicine/pgr-communications";
import { listIncidentOriginOptionsAction } from "@/shared/server/actions/safety/action-plans";

import { PageHeader } from "../../_ui/list";
import { ActionPlanForm } from "../_components/action-plan-form";

export const dynamic = "force-dynamic";

export default async function NewActionPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ originType?: string; originId?: string }>;
}) {
  await requireOfficeStaffPage();
  const sp = await searchParams;
  // NOB-110 (F6b): plano criado a partir da comunicação da Medicina ao PGR (só assunto e grupo).
  const communication =
    sp.originType === "medical_communication" && sp.originId
      ? await getPgrCommunicationAction(sp.originId)
      : null;
  const presetOrigin =
    communication && communication.ok
      ? {
          type: "medical_communication" as const,
          id: communication.data.id,
          label: `${communication.data.subject} — ${communication.data.scopeLabel}`,
        }
      : null;
  // Riscos de origem: busca no servidor dentro do formulário (G-21, F8 · P11).
  const incidentsResult = await listIncidentOriginOptionsAction();

  return (
    <div className="flex flex-col gap-6 px-6 py-8">
      <PageHeader
        backHref="/action-plans"
        title="Novo plano de ação"
        description="Plano 5W2H vinculado a um risco ou incidente do escritório."
      />
      {communication && !communication.ok ? (
        <p role="alert" className="text-sm">
          A comunicação de origem não está disponível para esta conta. Escolha outra
          origem.
        </p>
      ) : null}
      <ActionPlanForm
        presetOrigin={presetOrigin}
        incidentOptions={incidentsResult.ok ? incidentsResult.data : []}
        incidentOptionsFailed={!incidentsResult.ok}
        initial={{
          type: null,
          what: "",
          why: "",
          who: "",
          where: "",
          when: null,
          how: "",
          howMuch: null,
          priority: null,
        }}
      />
    </div>
  );
}
