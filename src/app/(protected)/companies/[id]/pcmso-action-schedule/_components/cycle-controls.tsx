"use client";

import { useState } from "react";

import type { CycleStatus } from "@/shared/domains/medicine/action-schedule";
import {
  actionCycleDependentsAction,
  baselineActionCycleAction,
  closeActionCycleAction,
  deleteActionCycleAction,
  suggestDefaultActionsAction,
} from "@/shared/server/actions/medicine/pcmso-action-schedule";

import { Button } from "../../../../_ui/button";
import { ConfirmDeleteButton } from "../../../../_ui/confirm-delete-button";
import { ConfirmModal } from "../../../../_ui/confirm-modal";
import { FormError } from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

/**
 * Comandos do ciclo, só os que valem na situação atual: sugerir ações (não encerrado), aprovar e
 * excluir (rascunho), encerrar (aprovado). O servidor e o banco conferem de novo.
 */
export function CycleControls({
  companyId,
  cycleId,
  status,
  basisPreview,
}: {
  companyId: string;
  cycleId: string;
  status: CycleStatus;
  /** Base declarada da aprovação (§4.3), mostrada na confirmação. */
  basisPreview: string;
}) {
  const { pending, feedback, run } = useActionFeedback();
  const [modal, setModal] = useState<"baseline" | "close" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  if (status === "closed") return null;

  return (
    <div className="flex flex-col gap-2">
      <FormError message={feedback.formError} details={feedback.details} />
      {message ? (
        <p role="status" className="text-accent-green text-sm font-semibold">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          label="Sugerir ações padrão"
          variant="secondary"
          pending={pending}
          onClick={() =>
            run(() => suggestDefaultActionsAction(cycleId), {
              onOk: (ok) =>
                setMessage(
                  ok.data.created.length
                    ? `${ok.data.created.length} ação(ões) padrão sugerida(s). Revise os textos e os meses antes de aprovar.`
                    : "Todas as ações padrão já estão no ciclo.",
                ),
            })
          }
        />
        {status === "draft" ? (
          <Button
            label="Aprovar programação"
            pending={pending}
            onClick={() => setModal("baseline")}
          />
        ) : null}
        {status === "baselined" ? (
          <Button
            label="Encerrar ciclo"
            variant="secondary"
            pending={pending}
            onClick={() => setModal("close")}
          />
        ) : null}
        {status === "draft" ? (
          <ConfirmDeleteButton
            id={cycleId}
            entityName="ciclo em rascunho"
            deleteAction={deleteActionCycleAction}
            loadDependentsAction={actionCycleDependentsAction}
            dependentLabels={{
              actions: "ações",
              examTargets: "metas de exame",
              events: "registros",
            }}
            description="O ciclo em rascunho é excluído com as ações dele. Ciclo aprovado é encerrado, nunca apagado."
            redirectTo={`/companies/${companyId}/pcmso-action-schedule`}
            hasLabel
          />
        ) : null}
      </div>
      <ConfirmModal
        open={modal === "baseline"}
        title="Aprovar a programação do ciclo?"
        description={`Depois da aprovação, os meses programados não mudam: mudanças viram reprogramações registradas no histórico. As metas de exame por trabalhador são congeladas. ${basisPreview}`}
        confirmLabel="Aprovar programação"
        variant="primary"
        pending={pending}
        onCancel={() => setModal(null)}
        onConfirm={() =>
          run(() => baselineActionCycleAction(cycleId, { confirm: true }), {
            onOk: () => {
              setModal(null);
              setMessage("Programação aprovada.");
            },
          })
        }
      />
      <ConfirmModal
        open={modal === "close"}
        title="Encerrar o ciclo?"
        description="Ciclo encerrado aceita só notas e anulações de registro. O programado × realizado fica como está."
        confirmLabel="Encerrar ciclo"
        variant="warning"
        pending={pending}
        onCancel={() => setModal(null)}
        onConfirm={() =>
          run(() => closeActionCycleAction(cycleId, {}), {
            onOk: () => {
              setModal(null);
              setMessage("Ciclo encerrado.");
            },
          })
        }
      />
    </div>
  );
}
