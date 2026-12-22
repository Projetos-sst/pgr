"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  PSYCHOSOCIAL_LISTENING_METHODS,
  PSYCHOSOCIAL_LISTENING_METHOD_LABELS,
  psychosocialListeningDetail,
  type PsychosocialEvaluationRecord,
} from "@/shared/domains/pgr/psychosocial-evaluation";
import {
  removePsychosocialEvaluationAction,
  savePsychosocialEvaluationAction,
} from "@/shared/server/actions/pgr/psychosocial-evaluation";

import { Button } from "../../../../../_ui/button";
import {
  CancelLink,
  FormActions,
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../../_ui/form";
import { useActionFeedback } from "../../../../../_ui/use-action-feedback";

const describePath = pathDescriber({
  fields: {
    justification: "Justificativa",
    listeningMethod: "Forma de escuta",
    listeningDescription: "Descrição da escuta",
    campaignId: "Campanha",
    confirmedBy: "Quem confirmou",
    confirmedOn: "Data da confirmação",
  },
});

const METHOD_OPTIONS = PSYCHOSOCIAL_LISTENING_METHODS.map((value) => ({
  value,
  label: PSYCHOSOCIAL_LISTENING_METHOD_LABELS[value],
}));

const brDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function PsychosocialEvaluationForm({
  pgrId,
  gesId,
  returnTo,
  record,
  campaigns,
  today,
}: {
  pgrId: string;
  gesId: string;
  returnTo: string;
  record: PsychosocialEvaluationRecord | null;
  campaigns: { id: string; name: string }[];
  today: string;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useActionFeedback({ describe: describePath });
  const [method, setMethod] = useState<string>(record?.listeningMethod ?? "");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    run(
      () =>
        savePsychosocialEvaluationAction(pgrId, gesId, {
          justification: fd.get("justification"),
          listeningMethod: fd.get("listeningMethod"),
          listeningDescription: fd.get("listeningDescription") ?? "",
          campaignId: fd.get("campaignId") ?? "",
          confirmedBy: fd.get("confirmedBy"),
          confirmedOn: fd.get("confirmedOn"),
        }),
      {
        slots: [
          "justification",
          "listeningMethod",
          "listeningDescription",
          "campaignId",
          "confirmedBy",
          "confirmedOn",
        ],
        onOk: () => router.push(returnTo),
        refresh: false,
      },
    );
  }

  function onRemove() {
    run(() => removePsychosocialEvaluationAction(pgrId, gesId), {});
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      {record ? (
        <section className="glass-card flex flex-col gap-3 rounded-xl p-5">
          <p role="status" className="text-text text-sm">
            Fatores psicossociais não identificados. Registrado por {record.recordedBy} em{" "}
            {brDate(record.recordedAt.slice(0, 10))}.
          </p>
          <p className="text-text-subtle text-xs">
            Escuta: {psychosocialListeningDetail(record)}. Confirmado por{" "}
            {record.confirmedBy} em {brDate(record.confirmedOn)}.
          </p>
          <div>
            <Button
              label="Remover registro"
              variant="secondary"
              onClick={onRemove}
              pending={pending}
            />
          </div>
        </section>
      ) : null}
      <FormSection
        title="Fatores psicossociais não identificados"
        description="Use só depois de ouvir os trabalhadores deste GES e registre como a escuta foi feita."
        columns={1}
      >
        <FormError message={feedback.formError} details={feedback.details} />
        <TextAreaField
          label="Justificativa"
          name="justification"
          required
          defaultValue={record?.justification}
          error={feedback.fields.justification}
          rows={4}
        />
        <SelectField
          label="Forma de escuta"
          name="listeningMethod"
          required
          value={method}
          onChange={setMethod}
          options={METHOD_OPTIONS}
          error={feedback.fields.listeningMethod}
        />
        {method === "campaign" ? (
          campaigns.length > 0 ? (
            <SelectField
              label="Campanha psicossocial"
              name="campaignId"
              required
              defaultValue={record?.campaignId}
              options={campaigns.map((c) => ({ value: c.id, label: c.name }))}
              error={feedback.fields.campaignId}
            />
          ) : (
            <p className="text-text-subtle text-sm">
              Não há campanha na unidade de trabalho deste GES.{" "}
              <Link
                href="/psychosocial/campaigns/new"
                className="text-primary underline"
              >
                Criar campanha
              </Link>
            </p>
          )
        ) : null}
        {method === "other" ? (
          <TextAreaField
            label="Descrição da escuta"
            name="listeningDescription"
            required
            defaultValue={record?.listeningDescription}
            error={feedback.fields.listeningDescription}
            rows={3}
          />
        ) : null}
        <TextField
          label="Quem confirmou com os trabalhadores (nome e função)"
          name="confirmedBy"
          required
          isFullWidth
          defaultValue={record?.confirmedBy}
          error={feedback.fields.confirmedBy}
        />
        <TextField
          label="Data da confirmação"
          name="confirmedOn"
          type="date"
          required
          defaultValue={record?.confirmedOn ?? today}
          error={feedback.fields.confirmedOn}
        />
      </FormSection>
      <FormActions>
        <CancelLink href={returnTo} />
        <SubmitButton pending={pending} label="Salvar avaliação" />
      </FormActions>
    </form>
  );
}
