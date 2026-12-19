"use client";

import { type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  COMMUNICATION_EVENT_LABELS,
  type CommunicationEventKind,
} from "@/shared/domains/medicine/pgr-communication";
import { recordPgrCommunicationEventAction } from "@/shared/server/actions/medicine/pgr-communications";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: {
    kind: "Evento",
    note: "Nota",
    actionPlanId: "Plano de ação",
    deliveredOn: "Data do envio",
  },
});

const NOTE_LABEL: Record<CommunicationEventKind, string> = {
  acknowledged: "Nota (opcional)",
  responded: "Resposta da equipe do PGR (mínimo 10 caracteres)",
  delivered_externally: "Meio e destinatário do envio (mínimo 10 caracteres)",
  closed: "Nota de encerramento (opcional)",
  cancelled: "Motivo do cancelamento (opcional)",
};

function EventForm({
  communicationId,
  kind,
  actionPlans,
}: {
  communicationId: string;
  kind: CommunicationEventKind;
  actionPlans: { id: string; label: string }[];
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        {COMMUNICATION_EVENT_LABELS[kind]}
      </summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              recordPgrCommunicationEventAction(communicationId, {
                kind,
                note: fd.get("note") ?? undefined,
                ...(kind === "responded"
                  ? { actionPlanId: fd.get("actionPlanId") ?? undefined }
                  : {}),
                ...(kind === "delivered_externally"
                  ? { deliveredOn: fd.get("deliveredOn") ?? undefined }
                  : {}),
              }),
            { slots: ["note", "actionPlanId", "deliveredOn"] },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <TextAreaField
          label={NOTE_LABEL[kind]}
          name="note"
          required={kind === "responded" || kind === "delivered_externally"}
          rows={3}
          isFullWidth
          error={feedback.fields.note}
        />
        {kind === "responded" && actionPlans.length ? (
          <SelectField
            label="Plano de ação desta comunicação (opcional)"
            name="actionPlanId"
            emptyLabel="— nenhum —"
            options={actionPlans.map((p) => ({ value: p.id, label: p.label }))}
            error={feedback.fields.actionPlanId}
          />
        ) : null}
        {kind === "delivered_externally" ? (
          <TextField
            label="Data do envio"
            name="deliveredOn"
            type="date"
            required
            error={feedback.fields.deliveredOn}
          />
        ) : null}
        <SubmitButton pending={pending} label="Registrar" />
      </form>
    </details>
  );
}

/** Ações da conta sobre a comunicação: só os eventos que ela pode registrar agora. */
export function CommunicationEvents({
  communicationId,
  availableEvents,
  actionPlans,
  actionPlansError = null,
}: {
  communicationId: string;
  availableEvents: CommunicationEventKind[];
  actionPlans: { id: string; label: string }[];
  /** Falha ao carregar os planos desta comunicação (a resposta segue possível, sem o vínculo). */
  actionPlansError?: string | null;
}) {
  if (!availableEvents.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {actionPlansError ? (
        <p role="alert" className="text-sm text-amber-900">
          Não foi possível carregar os planos de ação desta comunicação:{" "}
          {actionPlansError}
        </p>
      ) : null}
      {availableEvents.map((kind) => (
        <EventForm
          key={kind}
          communicationId={communicationId}
          kind={kind}
          actionPlans={actionPlans}
        />
      ))}
    </div>
  );
}
