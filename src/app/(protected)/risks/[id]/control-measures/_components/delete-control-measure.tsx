"use client";

import { deleteControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";

import { ConfirmDeleteButton } from "../../../../_ui/confirm-delete-button";

export function DeleteControlMeasure({
  riskId,
  id,
  redirectTo,
  hasLabel,
  summary,
}: {
  riskId: string;
  id: string;
  redirectTo?: string;
  hasLabel?: boolean;
  summary?: string;
}) {
  return (
    <ConfirmDeleteButton
      id={id}
      entityName="medida de controle"
      deleteAction={(measureId) => deleteControlMeasureAction(riskId, measureId)}
      description={
        summary
          ? `Remove a medida “${summary}”. As outras medidas do risco continuam. Esta ação é permanente.`
          : "Esta ação é permanente e remove apenas esta medida de controle do risco."
      }
      redirectTo={redirectTo}
      hasLabel={hasLabel}
    />
  );
}
