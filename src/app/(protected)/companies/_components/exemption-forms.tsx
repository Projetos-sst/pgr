"use client";

import type { FormEvent } from "react";

import {
  COMPANY_SIZE_LABELS,
  type CompanySize,
} from "@/shared/domains/exemption/exemption-common";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";

import {
  FormError,
  SelectField,
  FormActions,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../_ui/form";
import { useActionFeedback, type ActionOutcome } from "../../_ui/use-action-feedback";

type ExemptionAction = (companyId: string, input: unknown) => Promise<ActionOutcome>;

const describeExemptionPath = pathDescriber({
  fields: {
    companySize: "Porte",
    sizeEvidence: "Evidência do porte",
    digitalDeclarationOn: "Data da declaração digital",
    digitalDeclarationReference: "Referência da declaração digital",
    reason: "Motivo da revogação",
  },
});

export function DeclareExemptionFormBase({
  companyId,
  title,
  sizes,
  declare,
}: {
  companyId: string;
  title: string;
  sizes: readonly CompanySize[];
  declare: ExemptionAction;
}) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeExemptionPath,
  });
  const sizeOptions = sizes.map((size) => ({
    value: size,
    label: COMPANY_SIZE_LABELS[size],
  }));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        declare(companyId, {
          companySize: fd.get("companySize"),
          sizeEvidence: fd.get("sizeEvidence"),
          digitalDeclarationOn: fd.get("digitalDeclarationOn"),
          digitalDeclarationReference: fd.get("digitalDeclarationReference") ?? "",
        }),
      {
        slots: [
          "companySize",
          "sizeEvidence",
          "digitalDeclarationOn",
          "digitalDeclarationReference",
        ],
        onOk: () => form.reset(),
      },
    );
  }

  return (
    <details className="rounded-lg border border-white/50 p-4">
      <summary className="text-text cursor-pointer text-sm font-semibold">
        {title}
      </summary>
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="Porte"
          name="companySize"
          required
          options={sizeOptions}
          error={feedback.fields.companySize}
        />
        <TextField
          label="Evidência do porte (ex.: enquadramento no Simples Nacional)"
          name="sizeEvidence"
          required
          isFullWidth
          error={feedback.fields.sizeEvidence}
        />
        <TextField
          label="Data da declaração das informações digitais (NR-01 1.6.1)"
          name="digitalDeclarationOn"
          type="date"
          required
          error={feedback.fields.digitalDeclarationOn}
        />
        <TextField
          label="Referência da declaração digital (opcional: canal, protocolo)"
          name="digitalDeclarationReference"
          isFullWidth
          error={feedback.fields.digitalDeclarationReference}
        />
        <FormActions>
          <SubmitButton pending={pending} label="Registrar declaração" />
        </FormActions>
      </form>
    </details>
  );
}

export function RevokeExemptionFormBase({
  companyId,
  title,
  revoke,
}: {
  companyId: string;
  title: string;
  revoke: ExemptionAction;
}) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeExemptionPath,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(() => revoke(companyId, { reason: fd.get("reason") }), {
      slots: ["reason"],
      onOk: () => form.reset(),
    });
  }

  return (
    <details className="rounded-lg border border-white/50 p-4">
      <summary className="text-text cursor-pointer text-sm font-semibold">
        {title}
      </summary>
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
        <FormError message={feedback.formError} details={feedback.details} />
        <TextAreaField
          label="Motivo"
          name="reason"
          required
          rows={3}
          minLength={10}
          maxLength={2000}
          error={feedback.fields.reason}
        />
        <FormActions>
          <SubmitButton pending={pending} label="Revogar declaração" />
        </FormActions>
      </form>
    </details>
  );
}
