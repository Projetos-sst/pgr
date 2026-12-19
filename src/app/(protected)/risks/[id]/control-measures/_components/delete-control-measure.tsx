"use client";

import { deleteControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";

import { ConfirmDeleteButton } from "../../../../_ui/confirm-delete-button";

export function DeleteControlMeasure({
  riskId,
  id,
  redirectTo,
  hasLabel,
  entityName = "Medida de controle",
  onDeleted,
}: {
  riskId: string;
  id: string;
  redirectTo?: string;
  hasLabel?: boolean;
  entityName?: string;
  onDeleted?: () => void;
}) {
  return (
    <ConfirmDeleteButton
      id={id}
      entityName={entityName}
      deleteAction={(measureId) => deleteControlMeasureAction(riskId, measureId)}
      description="Esta ação é permanente e remove esta medida de controle do risco. O plano de ação ativo ligado a ela, se houver, é cancelado."
      redirectTo={redirectTo}
      hasLabel={hasLabel}
      confirmLabel="Excluir medida"
      onDeleted={() => onDeleted?.()}
    />
  );
}
