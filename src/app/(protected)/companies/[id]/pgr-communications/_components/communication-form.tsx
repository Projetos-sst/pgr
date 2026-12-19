"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  COMMUNICATION_BASES,
  COMMUNICATION_BASIS_LABELS,
  COMMUNICATION_DESTINATION_LABELS,
  COMMUNICATION_SCOPE_KINDS,
  COMMUNICATION_SCOPE_LABELS,
  DESCRIPTION_MIN,
  smallGroupWarning,
  type CommunicationScopeKind,
} from "@/shared/domains/medicine/pgr-communication";
import { createPgrCommunicationAction } from "@/shared/server/actions/medicine/pgr-communications";

import {
  FormActions,
  FormError,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

export type ScopeOption = {
  kind: CommunicationScopeKind;
  id: string;
  label: string;
  activeCount: number;
};

const describe = pathDescriber({
  fields: {
    basis: "Fundamento",
    scopeKind: "Tipo de grupo",
    scopeId: "Grupo",
    subject: "Assunto",
    description: "Descrição",
    destination: "Destino",
  },
});

/**
 * Nova comunicação ao PGR (só o coordenador em vigor chega aqui). O aviso de grupo pequeno
 * aparece ao escolher o grupo e não bloqueia o envio (D9.3).
 */
export function CommunicationForm({
  companyId,
  scopes,
  hasPgrModule,
}: {
  companyId: string;
  scopes: ScopeOption[];
  hasPgrModule: boolean;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useActionFeedback({ describe });
  const [kind, setKind] = useState<CommunicationScopeKind>("ges");
  const [scopeId, setScopeId] = useState("");
  const options = scopes.filter((s) => s.kind === kind);
  const selected = options.find((s) => s.id === scopeId);
  const warning = selected ? smallGroupWarning(selected.activeCount) : null;

  return (
    <form
      className="glass-card flex max-w-2xl flex-col gap-4 rounded-xl p-5"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        run(
          () =>
            createPgrCommunicationAction(companyId, {
              basis: fd.get("basis"),
              scopeKind: kind,
              scopeId,
              subject: fd.get("subject"),
              description: fd.get("description"),
              destination: fd.get("destination"),
            }),
          {
            slots: [
              "basis",
              "scopeKind",
              "scopeId",
              "subject",
              "description",
              "destination",
            ],
            refresh: false,
            onOk: (result) =>
              router.push(`/companies/${companyId}/pgr-communications/${result.data.id}`),
          },
        );
      }}
    >
      <FormError message={feedback.formError} details={feedback.details} />
      <SelectField
        label="Fundamento"
        name="basis"
        required
        options={COMMUNICATION_BASES.map((b) => ({
          value: b,
          label: COMMUNICATION_BASIS_LABELS[b],
        }))}
        error={feedback.fields.basis}
      />
      <SelectField
        label="Tipo de grupo (nunca um trabalhador)"
        name="scopeKind"
        required
        value={kind}
        onChange={(v) => {
          setKind((v || "ges") as CommunicationScopeKind);
          setScopeId("");
        }}
        options={COMMUNICATION_SCOPE_KINDS.map((k) => ({
          value: k,
          label: COMMUNICATION_SCOPE_LABELS[k],
        }))}
        error={feedback.fields.scopeKind}
      />
      <SelectField
        label="Grupo"
        name="scopeId"
        required
        value={scopeId}
        onChange={setScopeId}
        emptyLabel={options.length ? "— selecione —" : "— nenhum cadastrado —"}
        options={options.map((o) => ({
          value: o.id,
          label: `${o.label} (${o.activeCount} ativo(s))`,
        }))}
        error={feedback.fields.scopeId}
      />
      {warning ? (
        <p role="note" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {warning}
        </p>
      ) : null}
      <TextField
        label="Assunto (5 a 200 caracteres, sem CPF)"
        name="subject"
        required
        isFullWidth
        error={feedback.fields.subject}
      />
      <TextAreaField
        label={`Descrição (mínimo ${DESCRIPTION_MIN} caracteres; risco e grupo, sem dado individual)`}
        name="description"
        required
        rows={6}
        isFullWidth
        error={feedback.fields.description}
      />
      <SelectField
        label="Destino"
        name="destination"
        required
        defaultValue={hasPgrModule ? "internal_pgr" : "external_pgr"}
        options={(hasPgrModule
          ? (["internal_pgr", "external_pgr"] as const)
          : (["external_pgr"] as const)
        ).map((d) => ({ value: d, label: COMMUNICATION_DESTINATION_LABELS[d] }))}
        error={feedback.fields.destination}
      />
      <FormActions>
        <SubmitButton pending={pending} label="Enviar ao PGR" />
      </FormActions>
    </form>
  );
}
