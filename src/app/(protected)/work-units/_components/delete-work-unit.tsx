"use client";

import {
  deleteWorkUnitAction,
  getWorkUnitDependentsAction,
} from "@/shared/server/actions/pgr/work-units";

import { ConfirmDeleteButton } from "../../_ui/confirm-delete-button";

export function DeleteWorkUnit({
  id,
  redirectTo,
  variant = "icon",
}: {
  id: string;
  redirectTo?: string;
  variant?: "text" | "icon";
}) {
  return (
    <ConfirmDeleteButton
      id={id}
      entityName="unidade de obra"
      deleteAction={deleteWorkUnitAction}
      loadDependentsAction={getWorkUnitDependentsAction}
      dependentLabels={{
        ges: "GES vinculados",
        immunizationRecords: "Registros de imunização dos lotados (impedem a exclusão)",
      }}
      dependentNotices={{
        healthRecordsMayBeHidden:
          "Medicina desligada nesta empresa: podem existir registros de saúde (imunização) que não aparecem aqui.",
      }}
      redirectTo={redirectTo}
      hasLabel={variant === "text"}
    />
  );
}
