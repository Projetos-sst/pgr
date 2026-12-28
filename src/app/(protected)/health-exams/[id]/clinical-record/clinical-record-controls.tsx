"use client";

import type { FormEvent } from "react";

import {
  CLINICAL_NOTE_MAX,
  WORK_RESTRICTION_MAX,
  WORK_RESTRICTION_KIND_LABELS,
} from "@/shared/domains/medicine/clinical-record";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  addClinicalNoteAction,
  recordWorkRestrictionAction,
} from "@/shared/server/actions/medicine/clinical-record";

import { FormError, SubmitButton, TextAreaField } from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

// Só rótulos: o texto clínico digitado nunca entra no resumo de erro.
const describeClinicalPath = pathDescriber({
  fields: {
    content: "Observação clínica",
    restriction: "Restrição comunicada ao RH",
    kind: "Tipo de comunicação",
  },
});

const useSubmit = () => useActionFeedback({ describe: describeClinicalPath });

/** Nova observação clínica do prontuário, escrita pelo médico. Só inclusão: corrigir = novo registro. */
export function ClinicalNoteForm({ examId }: { examId: string }) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(() => addClinicalNoteAction(examId, { content: fd.get("content") ?? "" }), {
      slots: ["content"],
      onOk: () => form.reset(),
    });
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextAreaField
        label="Nova observação clínica"
        name="content"
        rows={4}
        required
        error={feedback.fields.content}
      />
      <p className="text-text-subtle text-xs">
        Registros não são editados nem apagados; uma correção entra como nova observação.
        Máximo de {CLINICAL_NOTE_MAX.toLocaleString("pt-BR")} caracteres.
      </p>
      <SubmitButton pending={pending} label="Registrar observação" />
    </form>
  );
}

/**
 * Comunicação ao RH da restrição necessária ao trabalho (MED-17): só a restrição funcional, sem
 * diagnóstico nem CID. O servidor recusa texto com código CID.
 */
export function WorkRestrictionForm({
  examId,
  hasCurrent,
}: {
  examId: string;
  hasCurrent: boolean;
}) {
  const { pending, feedback, run } = useSubmit();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        recordWorkRestrictionAction(examId, {
          // NOB-110 (F6a, D6.4): retorno gradativo é comunicado como a restrição (sem diagnóstico).
          kind: fd.get("kind") === "gradual_return" ? "gradual_return" : "restriction",
          restriction: fd.get("restriction") ?? "",
        }),
      { slots: ["restriction"], onOk: () => form.reset() },
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        <FormError message={feedback.formError} details={feedback.details} />
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="sr-only">Tipo de comunicação</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="kind" value="restriction" defaultChecked />
            {WORK_RESTRICTION_KIND_LABELS.restriction}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="kind" value="gradual_return" />
            {WORK_RESTRICTION_KIND_LABELS.gradual_return}
          </label>
        </fieldset>
        <TextAreaField
          label="Restrição comunicada ao RH"
          name="restriction"
          rows={3}
          required
          placeholder="Ex.: não levantar cargas acima de 10 kg por 30 dias."
          error={feedback.fields.restriction}
        />
        <p className="text-text-subtle text-xs">
          O RH lê este texto. Descreva só a restrição ao trabalho, sem diagnóstico nem
          CID. Máximo de {WORK_RESTRICTION_MAX.toLocaleString("pt-BR")} caracteres.
        </p>
        <SubmitButton pending={pending} label="Comunicar restrição" />
      </form>
      {hasCurrent ? (
        <button
          type="button"
          disabled={pending}
          className="text-primary self-start text-sm font-semibold underline disabled:opacity-60"
          onClick={() =>
            run(() => recordWorkRestrictionAction(examId, { kind: "withdrawal" }))
          }
        >
          Registrar que as restrições deixaram de valer
        </button>
      ) : null}
    </div>
  );
}
