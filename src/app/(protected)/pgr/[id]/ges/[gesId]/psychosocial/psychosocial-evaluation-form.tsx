"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { brDate } from "@/shared/domains/exemption/exemption-common";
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

import { ConfirmDeleteButton } from "../../../../../_ui/confirm-delete-button";
import { FieldHint } from "../../../../../_ui/field-hint";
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

function recordedLine(
  record: PsychosocialEvaluationRecord,
  recordedByName: string | null,
) {
  return `Registrado por ${recordedByName ?? "usuário removido da equipe"} em ${brDate(record.recordedAt.slice(0, 10))}.`;
}

export function RemovePsychosocialRecordButton({
  pgrId,
  gesId,
}: {
  pgrId: string;
  gesId: string;
}) {
  async function removeRecord(id: string) {
    const result = await removePsychosocialEvaluationAction(pgrId, id);
    return result.ok ? { ok: true as const, data: { id } } : result;
  }
  return (
    <ConfirmDeleteButton
      id={gesId}
      entityName="o registro de fatores psicossociais não identificados"
      description="A pendência da avaliação psicossocial volta a aparecer na Conferência deste PGR."
      deleteAction={removeRecord}
      hasLabel
      compact
      buttonLabel="Excluir registro"
      confirmLabel="Excluir registro"
    />
  );
}

export function PsychosocialRecordSummary({
  record,
  recordedByName,
}: {
  record: PsychosocialEvaluationRecord;
  recordedByName: string | null;
}) {
  return (
    <section className="glass-card flex flex-col gap-2 rounded-[20px] p-5 sm:p-6">
      <h2 className="text-text text-base font-extrabold tracking-tight">
        Fatores psicossociais não identificados
      </h2>
      <p className="text-text-muted text-sm">{recordedLine(record, recordedByName)}</p>
      <p className="text-text max-w-prose text-sm">{record.justification}</p>
      <p className="text-text-muted text-xs">
        Escuta: {psychosocialListeningDetail(record)}. Confirmado por {record.confirmedBy}{" "}
        em {brDate(record.confirmedOn)}.
      </p>
    </section>
  );
}

export function PsychosocialEvaluationForm({
  pgrId,
  gesId,
  returnTo,
  record,
  recordedByName,
  campaigns,
  newCampaignHref,
}: {
  pgrId: string;
  gesId: string;
  returnTo: string;
  record: PsychosocialEvaluationRecord | null;
  recordedByName: string | null;
  campaigns: { id: string; name: string }[];
  newCampaignHref: string;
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
          "listeningMethod",
          "campaignId",
          "listeningDescription",
          "confirmedBy",
          "confirmedOn",
          "justification",
        ],
        onOk: () => router.push(returnTo),
        refresh: false,
      },
    );
  }

  return (
    <form id="nao-identificados" onSubmit={onSubmit} className="flex flex-col gap-5">
      <FormSection
        title="Fatores psicossociais não identificados"
        description={
          record
            ? recordedLine(record, recordedByName)
            : "Use só depois de ouvir os trabalhadores deste GES e registre como a escuta foi feita."
        }
        columns={1}
      >
        <FormError message={feedback.formError} details={feedback.details} />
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
            <p className="text-text-muted text-sm">
              Não há campanha na unidade de trabalho deste GES.{" "}
              <Link
                href={newCampaignHref}
                target="_blank"
                rel="noopener"
                className="text-primary underline"
              >
                Criar campanha (abre em nova aba)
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
          label="Data da confirmação com os trabalhadores"
          name="confirmedOn"
          type="date"
          required
          defaultValue={record?.confirmedOn}
          error={feedback.fields.confirmedOn}
        />
        <div>
          <TextAreaField
            label="Justificativa"
            name="justification"
            required
            defaultValue={record?.justification}
            error={feedback.fields.justification}
            rows={4}
          />
          <FieldHint>
            mínimo de 20 caracteres. Diga o que os trabalhadores relataram.
          </FieldHint>
        </div>
      </FormSection>
      <FormActions>
        {record ? (
          <div className="mr-auto">
            <RemovePsychosocialRecordButton pgrId={pgrId} gesId={gesId} />
          </div>
        ) : null}
        <CancelLink href={returnTo} />
        <SubmitButton pending={pending} label="Salvar avaliação" />
      </FormActions>
    </form>
  );
}
