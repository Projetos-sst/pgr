"use client";

import { deleteControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";

import {
  ConfirmDeleteButton,
  stripTrailingPunctuation,
} from "../../../../_ui/confirm-delete-button";

export function DeleteControlMeasure({
  riskId,
  id,
  redirectTo,
  hasLabel,
  entityName = "medida de controle",
  summary,
  onDeleted,
}: {
  riskId: string;
  id: string;
  redirectTo?: string;
  hasLabel?: boolean;
  entityName?: string;
  summary?: string;
  onDeleted?: () => void;
}) {
  return (
    <ConfirmDeleteButton
      id={id}
      entityName={entityName}
      deleteAction={(measureId) => deleteControlMeasureAction(riskId, measureId)}
      description={
        summary
          ? `Remove a medida “${stripTrailingPunctuation(summary)}”. As outras medidas do risco continuam e o plano de ação ativo ligado a esta, se houver, é cancelado. Esta ação é permanente.`
          : "Esta ação é permanente e remove apenas esta medida de controle do risco. O plano de ação ativo ligado a ela, se houver, é cancelado."
      }
      redirectTo={redirectTo}
      hasLabel={hasLabel}
      confirmLabel="Excluir medida"
      onDeleted={() => onDeleted?.()}
    />
  );
}
