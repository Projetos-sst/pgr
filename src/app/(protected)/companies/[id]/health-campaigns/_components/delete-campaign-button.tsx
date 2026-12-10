"use client";

import { deleteHealthCampaignAction } from "@/shared/server/actions/medicine/health-campaigns";

import { ConfirmDeleteButton } from "../../../../_ui/confirm-delete-button";

/** Exclusão só de campanha planejada; as demais são canceladas (o servidor e a RLS conferem). */
export function DeleteCampaignButton({
  companyId,
  campaignId,
}: {
  companyId: string;
  campaignId: string;
}) {
  return (
    <ConfirmDeleteButton
      id={campaignId}
      entityName="campanha planejada"
      deleteAction={(id) => deleteHealthCampaignAction(companyId, id)}
      description="Só campanha ainda planejada pode ser excluída. O histórico guarda o registro da exclusão."
      redirectTo={`/companies/${companyId}/health-campaigns`}
      hasLabel
    />
  );
}
