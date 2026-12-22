"use client";

import type { FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { COMPANY_SIZE_LABELS } from "@/shared/domains/exemption/exemption-common";
import { PGR_EXEMPTION_SIZES } from "@/shared/domains/pgr/pgr-exemption";
import {
  declarePgrExemptionAction,
  revokePgrExemptionAction,
} from "@/shared/server/actions/pgr/pgr-exemption";

import {
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";
import { useActionFeedback } from "../../../_ui/use-action-feedback";

const describeExemptionPath = pathDescriber({
  fields: {
    companySize: "Porte",
    sizeEvidence: "Evidência do porte",
    digitalDeclarationOn: "Data da declaração digital",
    digitalDeclarationReference: "Referência da declaração digital",
    reason: "Motivo da revogação",
  },
});

const SIZE_OPTIONS = PGR_EXEMPTION_SIZES.map((size) => ({
  value: size,
  label: COMPANY_SIZE_LABELS[size],
}));

export function DeclarePgrExemptionForm({ companyId }: { companyId: string }) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeExemptionPath,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        declarePgrExemptionAction(companyId, {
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
        Declarar a dispensa do PGR (ato do empregador)
      </summary>
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="Porte"
          name="companySize"
          required
          options={SIZE_OPTIONS}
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
        <SubmitButton pending={pending} label="Registrar declaração" />
      </form>
    </details>
  );
}

export function RevokePgrExemptionForm({ companyId }: { companyId: string }) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeExemptionPath,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(() => revokePgrExemptionAction(companyId, { reason: fd.get("reason") }), {
      slots: ["reason"],
      onOk: () => form.reset(),
    });
  }

  return (
    <details className="rounded-lg border border-white/50 p-4">
      <summary className="text-text cursor-pointer text-sm font-semibold">
        Revogar a declaração de dispensa do PGR
      </summary>
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
        <FormError message={feedback.formError} details={feedback.details} />
        <TextAreaField
          label="Motivo"
          name="reason"
          required
          rows={3}
          error={feedback.fields.reason}
        />
        <SubmitButton pending={pending} label="Revogar declaração" />
      </form>
    </details>
  );
}
