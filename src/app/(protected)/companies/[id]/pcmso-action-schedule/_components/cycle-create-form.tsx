"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { createActionCycleAction } from "@/shared/server/actions/medicine/pcmso-action-schedule";

import { FormError, SubmitButton, TextAreaField, TextField } from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: { startMonth: "Mês inicial", note: "Observação" },
});

/** Novo ciclo: qualquer mês inicial (12 meses a partir dele). */
export function CycleCreateForm({
  companyId,
  defaultMonth,
}: {
  companyId: string;
  defaultMonth: string;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useActionFeedback({ describe });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        createActionCycleAction(companyId, {
          startMonth: fd.get("startMonth"),
          note: fd.get("note"),
        }),
      {
        slots: ["startMonth", "note"],
        refresh: false,
        onOk: (ok) =>
          router.push(`/companies/${companyId}/pcmso-action-schedule/${ok.data.id}`),
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Mês inicial do ciclo"
          name="startMonth"
          type="month"
          required
          defaultValue={defaultMonth}
          error={feedback.fields.startMonth}
        />
        <TextAreaField
          label="Observação (opcional)"
          name="note"
          rows={2}
          error={feedback.fields.note}
        />
      </div>
      <p className="text-text-subtle text-xs">
        O ciclo cobre 12 meses a partir do mês inicial e não pode se sobrepor a outro
        ciclo da empresa.
      </p>
      <div>
        <SubmitButton pending={pending} label="Criar ciclo" />
      </div>
    </form>
  );
}
