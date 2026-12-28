"use client";

import { useRef, type FormEvent } from "react";

import {
  BASIS_REFERENCE_MIN,
  REQUIRED_DOSES_MAX,
  BOOSTER_MONTHS_MAX,
  type ImmunizationRequirementView,
} from "@/shared/domains/medicine/immunization";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  createImmunizationRequirementAction,
  updateImmunizationRequirementAction,
} from "@/shared/server/actions/medicine/immunization";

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
    gesId: "GES",
    vaccineName: "Vacina",
    requiredDoses: "Doses do esquema",
    boosterMonths: "Reforço (meses)",
    basisReference: "Referência",
    linkedRiskDescription: "Risco ligado",
    status: "Situação",
  },
});
const SLOTS = [
  "gesId",
  "vaccineName",
  "requiredDoses",
  "boosterMonths",
  "basisReference",
  "linkedRiskDescription",
  "status",
] as const;

function SchemeFields({
  defaults,
  errors,
}: {
  defaults?: ImmunizationRequirementView;
  errors: Record<string, string | undefined>;
}) {
  return (
    <>
      <TextField
        label={`Doses do esquema (1 a ${REQUIRED_DOSES_MAX}, digitado pelo coordenador)`}
        name="requiredDoses"
        type="number"
        required
        defaultValue={defaults ? String(defaults.requiredDoses) : undefined}
        error={errors.requiredDoses}
      />
      <TextField
        label={`Reforço em meses (opcional, 1 a ${BOOSTER_MONTHS_MAX})`}
        name="boosterMonths"
        type="number"
        defaultValue={
          defaults?.boosterMonths ? String(defaults.boosterMonths) : undefined
        }
        error={errors.boosterMonths}
      />
      <TextAreaField
        label={`Referência (recomendação do Ministério da Saúde ou norma; mínimo ${BASIS_REFERENCE_MIN} caracteres)`}
        name="basisReference"
        required
        rows={3}
        defaultValue={defaults?.basisReference}
        error={errors.basisReference}
      />
      <TextField
        label="Risco do PGR ligado (opcional, texto)"
        name="linkedRiskDescription"
        isFullWidth
        defaultValue={defaults?.linkedRiskDescription}
        error={errors.linkedRiskDescription}
      />
    </>
  );
}

const scheme = (fd: FormData) => ({
  requiredDoses: fd.get("requiredDoses"),
  boosterMonths: fd.get("boosterMonths"),
  basisReference: fd.get("basisReference"),
  linkedRiskDescription: fd.get("linkedRiskDescription"),
});

/** Novo requisito por GES (só o coordenador em vigor chega aqui; o servidor confere de novo). */
export function RequirementCreateForm({
  companyId,
  gesOptions,
}: {
  companyId: string;
  gesOptions: { id: string; name: string }[];
}) {
  const form = useRef<HTMLFormElement>(null);
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        Novo requisito
      </summary>
      <form
        ref={form}
        className="mt-3 flex flex-col gap-3"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              createImmunizationRequirementAction(companyId, {
                gesId: fd.get("gesId"),
                vaccineName: fd.get("vaccineName"),
                ...scheme(fd),
              }),
            { slots: SLOTS, onOk: () => form.current?.reset() },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <SelectField
          label="GES"
          name="gesId"
          required
          emptyLabel={gesOptions.length ? "— selecione —" : "— nenhum GES cadastrado —"}
          options={gesOptions.map((g) => ({ value: g.id, label: g.name }))}
          error={feedback.fields.gesId}
        />
        <TextField
          label="Vacina (nome digitado; o sistema não tem lista)"
          name="vaccineName"
          required
          isFullWidth
          error={feedback.fields.vaccineName}
        />
        <SchemeFields errors={feedback.fields} />
        <FormActions>
          <SubmitButton pending={pending} label="Criar requisito" />
        </FormActions>
      </form>
    </details>
  );
}

/** Alterar esquema/referência ou retirar (definitivo). GES e vacina não mudam. */
export function RequirementEditForm({
  requirement,
}: {
  requirement: ImmunizationRequirementView;
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="text-primary cursor-pointer text-sm font-semibold">
        Alterar ou retirar
      </summary>
      <form
        className="mt-3 flex flex-col gap-3"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(
            () =>
              updateImmunizationRequirementAction(requirement.id, {
                ...scheme(fd),
                status: fd.get("status"),
              }),
            { slots: SLOTS },
          );
        }}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <SchemeFields defaults={requirement} errors={feedback.fields} />
        <SelectField
          label="Situação (retirar é definitivo)"
          name="status"
          required
          defaultValue="active"
          options={[
            { value: "active", label: "Manter ativo" },
            { value: "retired", label: "Retirar o requisito" },
          ]}
          error={feedback.fields.status}
        />
        <FormActions>
          <SubmitButton pending={pending} label="Salvar" />
        </FormActions>
      </form>
    </details>
  );
}
