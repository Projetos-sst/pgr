"use client";

import type { FormEvent } from "react";

import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE } from "@/shared/domains/medicine/health-campaigns";
import { recordHealthCampaignExecutionAction } from "@/shared/server/actions/medicine/health-campaigns";

import {
  FormActions,
  FormError,
  FormSection,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: {
    performedOn: "Data da realização",
    executionRecord: "O que foi feito",
    participantsCount: "Participantes",
    evidencePath: "Evidência",
  },
});

/**
 * Registro da realização (P5): data, o que foi feito, nº de participantes e, se houver, o caminho
 * da evidência. Conclui a campanha ("Realizada"); pode ser corrigido depois (fica no histórico).
 */
export function ExecutionForm({
  companyId,
  campaignId,
  initial,
  correction = false,
}: {
  companyId: string;
  campaignId: string;
  /** Campanha já realizada: o registro só é corrigido aqui (continua obrigatório). */
  correction?: boolean;
  initial: {
    performedOn: string | null;
    executionRecord: string | null;
    participantsCount: number | null;
    evidencePath: string | null;
  };
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const text = (key: string) => (fd.get(key) as string | null) ?? "";
    run(
      () =>
        recordHealthCampaignExecutionAction(companyId, campaignId, {
          performedOn: text("performedOn"),
          executionRecord: text("executionRecord"),
          participantsCount: text("participantsCount"),
          evidencePath: text("evidencePath"),
        }),
      { slots: ["performedOn", "executionRecord", "participantsCount", "evidencePath"] },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={feedback.formError} details={feedback.details} />
      <FormSection
        title={
          correction ? "Correção do registro da realização" : "Registro da realização"
        }
        description={HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE}
      >
        <TextField
          label="Data da realização"
          name="performedOn"
          type="date"
          required
          defaultValue={initial.performedOn}
          error={feedback.fields.performedOn}
        />
        <TextField
          label="Participantes (número)"
          name="participantsCount"
          type="number"
          defaultValue={
            initial.participantsCount == null ? "" : String(initial.participantsCount)
          }
          error={feedback.fields.participantsCount}
        />
        <TextAreaField
          label="O que foi feito"
          name="executionRecord"
          rows={4}
          required
          isFullWidth
          placeholder="Ex.: palestra de 40 minutos com distribuição de material; aferição de pressão no refeitório."
          defaultValue={initial.executionRecord}
          error={feedback.fields.executionRecord}
        />
        <TextField
          label="Evidência (caminho do arquivo, opcional)"
          name="evidencePath"
          isFullWidth
          placeholder="Ex.: GED/campanhas/2027/lista-de-presenca.pdf"
          defaultValue={initial.evidencePath}
          error={feedback.fields.evidencePath}
        />
      </FormSection>
      <FormActions>
        <SubmitButton
          pending={pending}
          label={correction ? "Corrigir registro" : "Registrar realização"}
        />
      </FormActions>
    </form>
  );
}
