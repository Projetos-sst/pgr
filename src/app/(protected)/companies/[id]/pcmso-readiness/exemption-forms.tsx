"use client";

import { useId, type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  COMPANY_SIZES,
  COMPANY_SIZE_LABELS,
} from "@/shared/domains/medicine/pcmso-exemption";
import {
  declarePcmsoExemptionAction,
  revokePcmsoExemptionAction,
} from "@/shared/server/actions/medicine/pcmso-exemption";

import {
  FieldError,
  FormError,
  SubmitButton,
  TextField,
  fieldClass,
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

/** Declaração da dispensa (só o owner vê; o servidor confere de novo as 4 condições). */
export function DeclareExemptionForm({ companyId }: { companyId: string }) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeExemptionPath,
  });
  const sizeErrorId = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(
      () =>
        declarePcmsoExemptionAction(companyId, {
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
        Declarar a dispensa do PCMSO (ato do empregador)
      </summary>
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
        <FormError message={feedback.formError} details={feedback.details} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-text font-semibold">
            Porte <span className="text-danger">*</span>
          </span>
          <select
            name="companySize"
            required
            defaultValue=""
            className={fieldClass}
            aria-invalid={feedback.fields.companySize ? true : undefined}
            aria-describedby={feedback.fields.companySize ? sizeErrorId : undefined}
          >
            <option value="">Selecione</option>
            {COMPANY_SIZES.map((size) => (
              <option key={size} value={size}>
                {COMPANY_SIZE_LABELS[size]}
              </option>
            ))}
          </select>
          <FieldError id={sizeErrorId} message={feedback.fields.companySize} />
        </label>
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

/** Revogação da declaração em vigor (só o owner vê). */
export function RevokeExemptionForm({ companyId }: { companyId: string }) {
  const { pending, feedback, run } = useActionFeedback({
    describe: describeExemptionPath,
  });
  const reasonErrorId = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fd = new FormData(form);
    run(() => revokePcmsoExemptionAction(companyId, { reason: fd.get("reason") }), {
      slots: ["reason"],
      onOk: () => form.reset(),
    });
  }

  return (
    <details className="rounded-lg border border-white/50 p-4">
      <summary className="text-text cursor-pointer text-sm font-semibold">
        Revogar a declaração de dispensa
      </summary>
      <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-4">
        <FormError message={feedback.formError} details={feedback.details} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-text font-semibold">
            Motivo <span className="text-danger">*</span>
          </span>
          <textarea
            name="reason"
            rows={3}
            required
            minLength={10}
            maxLength={2000}
            className={fieldClass}
            aria-invalid={feedback.fields.reason ? true : undefined}
            aria-describedby={feedback.fields.reason ? reasonErrorId : undefined}
          />
          <FieldError id={reasonErrorId} message={feedback.fields.reason} />
        </label>
        <SubmitButton pending={pending} label="Revogar declaração" />
      </form>
    </details>
  );
}
