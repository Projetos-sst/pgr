"use client";

import type { FormEvent } from "react";

import {
  CAT_NATURE_LABELS,
  CAT_NATURES,
  CAT_NOTE_MAX,
  CAT_NOTICE_GUIDANCE,
} from "@/shared/domains/medicine/cat-notice";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { createCatNoticeAction } from "@/shared/server/actions/medicine/cat-notices";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

// Só rótulos: o texto digitado nunca entra no resumo de erro.
const describe = pathDescriber({
  fields: {
    nature: "Natureza",
    eventOn: "Data do evento",
    leaveRecommended: "Afastamento",
    socialSecurityReferralRecommended: "Encaminhamento ao INSS",
    note: "Nota à organização",
  },
});

/**
 * Indicação de CAT (NOB-110, F6b, lacuna 10; NR-7 7.5.19.5 a–c, 7.5.19.6): ato explícito do médico
 * do exame. Nada é preenchido a partir do exame; sem CID e sem diagnóstico. Não emite a CAT.
 */
export function CatNoticeForm({
  examId,
  employeeId,
}: {
  examId: string;
  employeeId: string;
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <section className="glass-card flex flex-col gap-3 rounded-xl p-5 text-sm">
      <h2 className="text-text text-base font-semibold">Indicar CAT à organização</h2>
      <p className="text-text-subtle">{CAT_NOTICE_GUIDANCE}</p>
      <details className="border-border rounded-lg border p-3">
        <summary className="text-primary cursor-pointer font-semibold">
          Indicar CAT
        </summary>
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const note = String(fd.get("note") ?? "").trim();
            run(
              () =>
                createCatNoticeAction(employeeId, {
                  healthExamId: examId,
                  nature: fd.get("nature") ?? undefined,
                  eventOn: fd.get("eventOn") ?? undefined,
                  leaveRecommended: fd.get("leaveRecommended") === "on",
                  socialSecurityReferralRecommended:
                    fd.get("socialSecurityReferralRecommended") === "on",
                  ...(note ? { note } : {}),
                }),
              { slots: ["nature", "eventOn", "note"] },
            );
          }}
        >
          <FormError message={feedback.formError} details={feedback.details} />
          <SelectField
            label="Natureza"
            name="nature"
            required
            emptyLabel="— selecione —"
            options={CAT_NATURES.map((n) => ({ value: n, label: CAT_NATURE_LABELS[n] }))}
            error={feedback.fields.nature}
          />
          <TextField
            label="Data do evento ou do diagnóstico ocupacional"
            name="eventOn"
            type="date"
            required
            error={feedback.fields.eventOn}
          />
          <label className="flex items-center gap-2">
            <input type="checkbox" name="leaveRecommended" /> Indico o afastamento do
            trabalho
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="socialSecurityReferralRecommended" /> Indico o
            encaminhamento à Previdência Social (afastamento acima de 15 dias)
          </label>
          <TextAreaField
            label={`Nota à organização (opcional, até ${CAT_NOTE_MAX} caracteres, sem CID e sem diagnóstico)`}
            name="note"
            rows={3}
            isFullWidth
            error={feedback.fields.note}
          />
          <SubmitButton pending={pending} label="Indicar" />
        </form>
      </details>
    </section>
  );
}
