"use client";

import { deleteRiskFromPgrAction } from "@/shared/server/actions/pgr/pgr-risks";
import {
  deleteRiskAction,
  getRiskDependentsAction,
} from "@/shared/server/actions/pgr/risks";

import { ConfirmDeleteButton } from "../../_ui/confirm-delete-button";

const DEPENDENT_LABELS = {
  assessments: "Avaliações",
  controlMeasures: "Medidas de controle",
  activeActionPlans: "Planos de ação ativos que serão cancelados",
  pgrs: "Também usado em",
  lockedPgrs:
    "Em PGR assinado ou publicado (o arquivo já emitido fica como está; o inventário e os arquivos gerados depois ficam sem este risco)",
};

const HIGHLIGHTED_DEPENDENTS = ["lockedPgrs"];

export function DeleteRisk({
  id,
  redirectTo,
  hasLabel,
  pgrId,
  entityName = "Risco",
  buttonLabel,
  compact,
  onDeleted,
}: {
  id: string;
  redirectTo?: string;
  hasLabel?: boolean;
  pgrId?: string;
  entityName?: string;
  buttonLabel?: string;
  compact?: boolean;
  onDeleted?: (cancelledPlans: number) => void;
}) {
  return (
    <ConfirmDeleteButton
      id={id}
      entityName={entityName}
      deleteAction={async (riskId) => {
        const result = await (pgrId
          ? deleteRiskFromPgrAction(pgrId, riskId)
          : deleteRiskAction(riskId));
        if (result.ok) onDeleted?.(result.data.cancelledPlans);
        return result;
      }}
      loadDependentsAction={(riskId) => getRiskDependentsAction(riskId, pgrId)}
      dependentLabels={DEPENDENT_LABELS}
      description="Esta ação é permanente. Avaliações e medidas de controle vinculadas a este risco são removidas em cascata e os planos de ação ativos ligados a ele são cancelados."
      redirectTo={redirectTo}
      hasLabel={hasLabel}
      buttonLabel={buttonLabel}
      compact={compact}
      confirmLabel="Excluir risco"
      highlightedDependents={HIGHLIGHTED_DEPENDENTS}
    />
  );
}
