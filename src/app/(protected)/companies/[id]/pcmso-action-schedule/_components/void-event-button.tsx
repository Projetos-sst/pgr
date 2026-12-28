"use client";

import { useState } from "react";

import { voidScheduleEventAction } from "@/shared/server/actions/medicine/pcmso-action-schedule";

import { ConfirmModal } from "../../../../_ui/confirm-modal";
import { FormError } from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

/** Anula um registro com motivo; o original fica no histórico, riscado. */
export function VoidEventButton({ eventId, label }: { eventId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { pending, feedback, run } = useActionFeedback();
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-danger text-xs underline"
      >
        Anular registro
      </button>
      <ConfirmModal
        open={open}
        title={`Anular "${label}"?`}
        description="A anulação fica no histórico com o motivo; o registro original não é apagado."
        confirmLabel="Anular registro"
        variant="danger"
        pending={pending}
        onCancel={() => setOpen(false)}
        onConfirm={() =>
          run(() => voidScheduleEventAction(eventId, { reason }), {
            onOk: () => {
              setOpen(false);
              setReason("");
            },
          })
        }
      >
        <label className="flex flex-col gap-1 text-sm">
          Motivo da anulação (mínimo 10 caracteres)
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            className="glass-input rounded-field px-2 py-1"
          />
        </label>
        <FormError message={feedback.formError} details={feedback.details} />
      </ConfirmModal>
    </>
  );
}
