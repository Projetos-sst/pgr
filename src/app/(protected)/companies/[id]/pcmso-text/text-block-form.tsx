"use client";

import type { FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { definePcmsoTextBlockAction } from "@/shared/server/actions/medicine/pcmso-text-blocks";

import { FormError, SubmitButton, TextAreaField } from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

const describeTextBlockPath = pathDescriber({
  fields: {
    key: "Bloco de texto",
    body: "Texto do bloco",
    revertToDefault: "Voltar ao texto padrão",
  },
});

/**
 * Nova versão de um bloco editável do texto-base do PCMSO. Só aparece para o coordenador em vigor
 * (o servidor e a RLS conferem de novo). Parte do texto efetivo atual; "Adotar o texto padrão"
 * registra a adoção expressa do texto do modelo.
 */
export function TextBlockForm({
  companyId,
  blockKey,
  body,
  edited,
}: {
  companyId: string;
  blockKey: string;
  body: string;
  edited: boolean;
}) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeTextBlockPath,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        definePcmsoTextBlockAction(companyId, {
          key: blockKey,
          body: fd.get("body"),
        }),
      { slots: ["body"] },
    );
  }

  function adoptDefault() {
    run(() =>
      definePcmsoTextBlockAction(companyId, { key: blockKey, revertToDefault: true }),
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <FormError message={feedback.formError} details={feedback.details} />
      <TextAreaField
        label="Texto do bloco"
        name="body"
        defaultValue={body}
        rows={8}
        required
        error={feedback.fields.body}
      />
      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pending={pending} label="Registrar nova versão" />
        <button
          type="button"
          onClick={adoptDefault}
          disabled={pending}
          className="text-sm underline disabled:opacity-50"
        >
          {edited
            ? "Voltar ao texto padrão do modelo"
            : "Adotar o texto padrão do modelo"}
        </button>
      </div>
    </form>
  );
}
