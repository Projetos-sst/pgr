"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { createGesVersionAction } from "@/shared/server/actions/pgr/ges";
import { deleteRiskFromPgrAction } from "@/shared/server/actions/pgr/pgr-risks";
import {
  deleteRiskAction,
  getRiskDependentsAction,
} from "@/shared/server/actions/pgr/risks";

import { Button } from "../../_ui/button";
import { ConfirmDeleteButton } from "../../_ui/confirm-delete-button";

const DEPENDENT_LABELS = {
  assessments: "Avaliações",
  controlMeasures: "Medidas de controle",
  activeActionPlans: "Planos de ação ativos que serão cancelados",
  pgrs: "Em PGR em rascunho (o risco sai deles também)",
  issuedPgrs: "Em PGR emitido ou vigente",
};

const HIDDEN_DEPENDENT_KEYS = ["gesId"];

const ISSUED_MESSAGE =
  "Este risco é de um GES que está em PGR emitido ou vigente. Crie uma nova versão do GES: ela entra no lugar dele só nos PGRs em rascunho, e os emitidos continuam como estão.";

const DESCRIPTION =
  "O risco sai do inventário e dos PGRs em rascunho, com as avaliações, medidas e EPIs dele. Ele fica guardado no histórico, com quem excluiu e quando. Os planos de ação ativos ligados a ele são cancelados.";

function CreateGesVersion({ gesId }: { gesId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function create() {
    setError(null);
    startTransition(async () => {
      const result = await createGesVersionAction(gesId);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      router.push(`/ges/${result.data.id}`);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-2">
      {error ? <p className="text-xs font-semibold text-red-600">{error}</p> : null}
      <Button
        label="Criar nova versão do GES"
        pendingLabel="Criando…"
        pending={pending}
        onClick={create}
      />
    </div>
  );
}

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
      description={DESCRIPTION}
      redirectTo={redirectTo}
      hasLabel={hasLabel}
      buttonLabel={buttonLabel}
      compact={compact}
      confirmLabel="Excluir risco"
      hiddenDependentKeys={HIDDEN_DEPENDENT_KEYS}
      blockingDependent={{
        key: "issuedPgrs",
        message: ISSUED_MESSAGE,
        action: ({ gesId }) =>
          typeof gesId === "string" ? <CreateGesVersion gesId={gesId} /> : null,
      }}
    />
  );
}
