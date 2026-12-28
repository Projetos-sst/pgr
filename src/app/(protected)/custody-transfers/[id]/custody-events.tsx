"use client";

import type { FormEvent } from "react";

import {
  CUSTODY_EVENT_LABELS,
  type CustodyEventKind,
} from "@/shared/domains/medicine/custody-transfer";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { recordCustodyTransferEventAction } from "@/shared/server/actions/medicine/custody-transfers";

import { FormError, SubmitButton, TextAreaField } from "../../_ui/form";
import { useActionFeedback } from "../../_ui/use-action-feedback";

const describe = pathDescriber({ fields: { kind: "Evento", note: "Nota" } });

const NOTE_LABEL: Record<CustodyEventKind, string> = {
  accepted: "Nota (opcional)",
  accepted_with_reservations: "Ressalvas (mínimo 10 caracteres, sem dado clínico)",
  not_received: "O que não foi recebido ou está insuficiente (mínimo 10 caracteres)",
  custody_by_organization: "Local e responsável pela guarda (mínimo 10 caracteres)",
  cancelled: "Motivo do cancelamento (mínimo 10 caracteres)",
};

function EventForm({ transferId, kind }: { transferId: string; kind: CustodyEventKind }) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        {CUSTODY_EVENT_LABELS[kind]}
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const note = String(new FormData(e.currentTarget).get("note") ?? "").trim();
          run(
            () =>
              recordCustodyTransferEventAction(transferId, {
                kind,
                ...(note ? { note } : {}),
              }),
            { slots: ["note"] },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <TextAreaField
          label={NOTE_LABEL[kind]}
          name="note"
          required={kind !== "accepted"}
          rows={2}
          isFullWidth
          error={feedback.fields.note}
        />
        <SubmitButton pending={pending} label="Registrar" />
      </form>
    </details>
  );
}

/** Só os eventos que a conta pode registrar agora (sucessor ou owner). */
export function CustodyEvents({
  transferId,
  availableEvents,
}: {
  transferId: string;
  availableEvents: CustodyEventKind[];
}) {
  if (!availableEvents.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {availableEvents.map((kind) => (
        <EventForm key={kind} transferId={transferId} kind={kind} />
      ))}
    </div>
  );
}
