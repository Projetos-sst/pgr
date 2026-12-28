"use client";

import { useState, type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { recordScheduleEventAction } from "@/shared/server/actions/medicine/pcmso-action-schedule";

import {
  FormActions,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: {
    kind: "Registro",
    slotMonth: "Mês programado",
    toMonth: "Novo mês",
    performedOn: "Data da realização",
    evidenceReference: "Evidência",
    reason: "Motivo",
  },
});

type Kind = "rescheduled" | "performed" | "justified" | "cancelled" | "note";

const KIND_LABELS: Record<Kind, string> = {
  rescheduled: "Reprogramar mês",
  performed: "Registrar realização",
  justified: "Justificar atraso",
  cancelled: "Cancelar (mês ou ação)",
  note: "Nota",
};

/**
 * Registros da ação depois da aprovação. Realização manual só aparece em fonte manual (fonte
 * automática vem do fato registrado no sistema). O mês original nunca é reescrito.
 */
export function EventForm({
  actionId,
  slots,
  months,
  manual,
  closed = false,
}: {
  actionId: string;
  /** Meses originais (AAAA-MM) com o mês atual, para o seletor. */
  slots: readonly { original: string; label: string }[];
  months: readonly { key: string; label: string }[];
  manual: boolean;
  /** Ciclo encerrado: só nota. */
  closed?: boolean;
}) {
  const kinds: Kind[] = closed
    ? ["note"]
    : [
        ...(slots.length ? (["rescheduled"] as Kind[]) : []),
        ...(manual && slots.length ? (["performed"] as Kind[]) : []),
        ...(slots.length ? (["justified"] as Kind[]) : []),
        "cancelled",
        "note",
      ];
  const [kind, setKind] = useState<Kind>(kinds[0]);
  const { pending, feedback, run } = useActionFeedback({ describe });
  const needsSlot =
    kind === "rescheduled" || kind === "performed" || kind === "justified";
  const slotOptions = slots.map((s) => ({ value: s.original, label: s.label }));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    const slotMonth = fd.get("slotMonth") || null;
    const body =
      kind === "rescheduled"
        ? { kind, slotMonth, toMonth: fd.get("toMonth"), reason: fd.get("reason") }
        : kind === "performed"
          ? {
              kind,
              slotMonth,
              performedOn: fd.get("performedOn"),
              evidenceReference: fd.get("evidenceReference"),
            }
          : { kind, slotMonth, reason: fd.get("reason") };
    run(() => recordScheduleEventAction(actionId, body), {
      slots: ["slotMonth", "toMonth", "performedOn", "evidenceReference", "reason"],
      onOk: () => form.reset(),
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3 text-sm">
      <FormError message={feedback.formError} details={feedback.details} />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label="Registro"
          name="kind"
          required
          value={kind}
          onChange={(v) => setKind(v as Kind)}
          options={kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
        />
        {slots.length ? (
          <SelectField
            label={
              needsSlot
                ? "Mês programado (original)"
                : "Mês (opcional: vazio = ação inteira)"
            }
            name="slotMonth"
            required={needsSlot}
            emptyLabel={needsSlot ? undefined : "Ação inteira"}
            options={slotOptions}
            error={feedback.fields.slotMonth}
          />
        ) : null}
        {kind === "rescheduled" ? (
          <SelectField
            label="Novo mês"
            name="toMonth"
            required
            options={months.map((m) => ({ value: m.key, label: m.label }))}
            error={feedback.fields.toMonth}
          />
        ) : null}
        {kind === "performed" ? (
          <>
            <TextField
              label="Data da realização"
              name="performedOn"
              type="date"
              required
              error={feedback.fields.performedOn}
            />
            <TextField
              label="Evidência (referência)"
              name="evidenceReference"
              required
              placeholder="Ex.: lista de presença nº, ata, documento no GED"
              error={feedback.fields.evidenceReference}
            />
          </>
        ) : (
          <TextAreaField
            label={
              kind === "justified" ? "Justificativa" : kind === "note" ? "Nota" : "Motivo"
            }
            name="reason"
            required
            rows={2}
            error={feedback.fields.reason}
          />
        )}
      </div>
      <FormActions>
        <SubmitButton pending={pending} label={KIND_LABELS[kind]} />
      </FormActions>
    </form>
  );
}
