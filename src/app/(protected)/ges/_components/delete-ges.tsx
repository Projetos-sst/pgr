"use client";

import { deleteGesAction, getGesDependentsAction } from "@/shared/server/actions/pgr/ges";

import { ConfirmDeleteButton } from "../../_ui/confirm-delete-button";

export function DeleteGes({
  id,
  redirectTo,
  hasLabel,
}: {
  id: string;
  redirectTo?: string;
  hasLabel?: boolean;
}) {
  return (
    <ConfirmDeleteButton
      id={id}
      entityName="GES"
      deleteAction={deleteGesAction}
      loadDependentsAction={getGesDependentsAction}
      dependentLabels={{
        jobRoleLinks: "Vínculos de função (removidos)",
        employees: "Funcionários (ficarão sem GES)",
        immunizationRequirements:
          "Requisitos de imunização do PCMSO (impedem a exclusão)",
      }}
      redirectTo={redirectTo}
      hasLabel={hasLabel}
    />
  );
}
