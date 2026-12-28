"use client";

import { deleteScheduleActionAction } from "@/shared/server/actions/medicine/pcmso-action-schedule";

import { ConfirmDeleteButton } from "../../../../_ui/confirm-delete-button";

/** Exclusão só com o ciclo em rascunho; depois da aprovação, a ação é cancelada com motivo. */
export function DeleteActionButton({
  actionId,
  redirectTo,
}: {
  actionId: string;
  redirectTo: string;
}) {
  return (
    <ConfirmDeleteButton
      id={actionId}
      entityName="ação do ciclo em rascunho"
      deleteAction={deleteScheduleActionAction}
      description="Só ação de ciclo em rascunho é excluída. Depois da aprovação, cancele a ação com motivo."
      redirectTo={redirectTo}
      hasLabel
    />
  );
}
