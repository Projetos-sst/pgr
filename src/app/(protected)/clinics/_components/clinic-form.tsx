"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

import {
  CLINIC_STATUS_LABELS,
  CLINIC_STATUSES,
  type ClinicInput,
} from "@/shared/domains/medicine/clinics";
import { maskCnpjInput } from "@/shared/domains/pgr/companies";
import {
  createClinicAction,
  updateClinicAction,
} from "@/shared/server/actions/medicine/clinics";

import { AddressFields, emptyAddress, type AddressValue } from "../../_ui/address-fields";
import {
  CancelLink,
  FormActions,
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../_ui/form";

const STATUS_OPTIONS = CLINIC_STATUSES.map((value) => ({
  value,
  label: CLINIC_STATUS_LABELS[value],
}));

export type ClinicFormInitial = {
  name: string;
  cnpj: string | null;
  address: AddressValue;
  phone: string | null;
  email: string | null;
  contactName: string | null;
  notes: string | null;
  status: string;
};

/** Cadastro e edição da clínica (endereço com preenchimento por CEP via ViaCEP). */
export function ClinicForm({
  id,
  initial,
}: {
  id?: string;
  initial?: ClinicFormInitial;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [address, setAddress] = useState<AddressValue>(
    initial?.address ?? emptyAddress(),
  );
  const [cnpj, setCnpj] = useState(initial?.cnpj ? maskCnpjInput(initial.cnpj) : "");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const text = (key: string) => (fd.get(key) as string | null) ?? "";
    const input: ClinicInput = {
      name: text("name"),
      cnpj,
      ...address,
      phone: text("phone"),
      email: text("email"),
      contactName: text("contactName"),
      notes: text("notes"),
      status: (text("status") || "active") as ClinicInput["status"],
    };
    startTransition(async () => {
      const result = id
        ? await updateClinicAction(id, input)
        : await createClinicAction(input);
      if (result.ok) {
        setErrors({});
        setFormError(null);
        router.push("/clinics");
        router.refresh();
      } else {
        setErrors(result.error.fields ?? {});
        setFormError(result.error.fields ? null : result.error.message);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <FormError message={formError} />

      <FormSection title="Dados da clínica">
        <TextField
          label="Nome"
          name="name"
          required
          isFullWidth
          placeholder="Ex.: Clínica Saúde do Trabalho"
          defaultValue={initial?.name}
          error={errors.name}
        />
        <TextField
          label="CNPJ (opcional)"
          name="cnpj"
          isMono
          placeholder="00.000.000/0000-00"
          value={cnpj}
          onChange={(value) => setCnpj(maskCnpjInput(value))}
          error={errors.cnpj}
        />
        <SelectField
          label="Status"
          name="status"
          defaultValue={initial?.status ?? "active"}
          options={STATUS_OPTIONS}
          error={errors.status}
        />
        <TextField
          label="Telefone"
          name="phone"
          placeholder="Ex.: (98) 3232-1010"
          defaultValue={initial?.phone}
          error={errors.phone}
        />
        <TextField
          label="E-mail"
          name="email"
          placeholder="contato@clinica.com.br"
          defaultValue={initial?.email}
          error={errors.email}
        />
        <TextField
          label="Pessoa de contato"
          name="contactName"
          defaultValue={initial?.contactName}
          error={errors.contactName}
        />
        <TextAreaField
          label="Observações"
          name="notes"
          rows={3}
          defaultValue={initial?.notes}
          error={errors.notes}
        />
      </FormSection>

      <AddressFields value={address} onChange={setAddress} errors={errors} />

      <FormActions>
        <CancelLink href="/clinics" />
        <SubmitButton
          pending={pending}
          label={id ? "Salvar clínica" : "Cadastrar clínica"}
        />
      </FormActions>
    </form>
  );
}
