"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import {
  getHealthCampaignCatalogEntry,
  HEALTH_CAMPAIGN_CATALOG,
  HEALTH_CAMPAIGN_VARIABLE_PERIOD_LABEL,
  healthCampaignSourceLabel,
  suggestedPeriodForYear,
} from "@/shared/domains/medicine/health-campaign-catalog";
import {
  HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE,
  HEALTH_CAMPAIGN_STATUS_LABELS,
  type HealthCampaignStatus,
} from "@/shared/domains/medicine/health-campaigns";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import {
  createHealthCampaignAction,
  updateHealthCampaignAction,
} from "@/shared/server/actions/medicine/health-campaigns";

import {
  FormActions,
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: {
    catalogCode: "Campanha do catálogo",
    theme: "Tema",
    periodStart: "Início do período",
    periodEnd: "Fim do período",
    targetAudience: "Público-alvo",
    responsibleName: "Responsável",
    responsibleUserId: "Conta do responsável",
    status: "Situação",
    objective: "Objetivo",
    goal: "Meta",
    indicator: "Indicador",
    notes: "Observações",
    performedOn: "Data da realização",
    executionRecord: "Registro da realização",
    participantsCount: "Participantes",
    evidencePath: "Evidência",
  },
});

const SLOTS = [
  "catalogCode",
  "theme",
  "periodStart",
  "periodEnd",
  "targetAudience",
  "responsibleName",
  "status",
  "objective",
  "goal",
  "indicator",
  "notes",
];

export type CampaignFormInitial = {
  catalogCode: string | null;
  theme: string;
  periodStart: string;
  periodEnd: string;
  targetAudience: string;
  responsibleName: string;
  responsibleUserId: string | null;
  status: HealthCampaignStatus;
  objective: string | null;
  goal: string | null;
  indicator: string | null;
  notes: string | null;
  performedOn: string | null;
  executionRecord: string | null;
  participantsCount: number | null;
  evidencePath: string | null;
};

const CATALOG_OPTIONS = HEALTH_CAMPAIGN_CATALOG.map((entry) => ({
  value: entry.code,
  label: `${entry.theme} — ${entry.suggestedPeriod.label} (${healthCampaignSourceLabel(entry)})`,
}));

/**
 * Cadastro e edição da campanha de saúde (NOB-108). Os cinco campos do médico (P5) vêm primeiro:
 * tema, período, público-alvo e responsável (o registro da realização tem formulário próprio).
 * O catálogo do Ministério da Saúde é só sugestão: escolher uma entrada preenche tema, público e
 * período (meses do ano), e o período variável pede confirmação.
 */
export function CampaignForm({
  companyId,
  campaignId,
  initial,
  defaultYear,
}: {
  companyId: string;
  campaignId?: string;
  initial?: CampaignFormInitial;
  defaultYear: number;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useActionFeedback({ describe });
  const [catalogCode, setCatalogCode] = useState(initial?.catalogCode ?? "");
  const [theme, setTheme] = useState(initial?.theme ?? "");
  const [audience, setAudience] = useState(initial?.targetAudience ?? "");
  const [start, setStart] = useState(initial?.periodStart ?? "");
  const [end, setEnd] = useState(initial?.periodEnd ?? "");
  const entry = catalogCode ? getHealthCampaignCatalogEntry(catalogCode) : null;
  const done = initial?.status === "done";
  const statusOptions = (
    Object.keys(HEALTH_CAMPAIGN_STATUS_LABELS) as HealthCampaignStatus[]
  )
    // "Realizada" só pelo registro da realização (exige data e relato).
    .filter((value) => value !== "done" || done)
    .map((value) => ({ value, label: HEALTH_CAMPAIGN_STATUS_LABELS[value] }));

  function pickCatalog(code: string) {
    setCatalogCode(code);
    const picked = code ? getHealthCampaignCatalogEntry(code) : null;
    if (!picked) return;
    setTheme(picked.theme);
    setAudience(picked.suggestedAudience);
    const year = Number((start || `${defaultYear}`).slice(0, 4)) || defaultYear;
    const period = suggestedPeriodForYear(picked, year);
    // Período variável: nunca reaproveitar as datas do ano de referência.
    setStart(period?.start ?? "");
    setEnd(period?.end ?? "");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const text = (key: string) => (fd.get(key) as string | null) ?? "";
    const input = {
      catalogCode,
      theme,
      periodStart: start,
      periodEnd: end,
      targetAudience: audience,
      responsibleName: text("responsibleName"),
      responsibleUserId: initial?.responsibleUserId ?? "",
      status: text("status") || "planned",
      objective: text("objective"),
      goal: text("goal"),
      indicator: text("indicator"),
      notes: text("notes"),
      // O registro da realização é mantido como está (formulário próprio).
      performedOn: initial?.performedOn ?? "",
      executionRecord: initial?.executionRecord ?? "",
      participantsCount: initial?.participantsCount ?? "",
      evidencePath: initial?.evidencePath ?? "",
    };
    run(
      () =>
        campaignId
          ? updateHealthCampaignAction(companyId, campaignId, input)
          : createHealthCampaignAction(companyId, input),
      {
        slots: SLOTS,
        onOk: (result) => {
          if (!campaignId && result.ok)
            router.push(`/companies/${companyId}/health-campaigns/${result.data.id}`);
        },
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <FormError message={feedback.formError} details={feedback.details} />
      <p role="note" className="text-text-muted text-[13px]">
        {HEALTH_CAMPAIGN_NO_CLINICAL_DATA_NOTICE}
      </p>

      <FormSection
        title="Campanha (campos obrigatórios)"
        description="Tema, período, público-alvo e responsável. O catálogo do Ministério da Saúde é só sugestão: a empresa define as suas campanhas."
      >
        <SelectField
          label="Partir do catálogo (opcional)"
          name="catalogCode"
          value={catalogCode}
          onChange={pickCatalog}
          options={CATALOG_OPTIONS}
          emptyLabel="Campanha própria da empresa"
          error={feedback.fields.catalogCode}
          isFullWidth
        />
        {entry ? (
          <p className="text-text-muted text-[13px] sm:col-span-2">
            {healthCampaignSourceLabel(entry)} ·{" "}
            <a
              href={entry.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              fonte oficial
            </a>{" "}
            · {entry.description}
            {entry.suggestedPeriod.kind === "variable" ? (
              <strong className="text-accent-amber-strong block">
                {HEALTH_CAMPAIGN_VARIABLE_PERIOD_LABEL}: as datas de{" "}
                {entry.suggestedPeriod.referenceYear} ({entry.suggestedPeriod.label}) não
                valem para outro ano.
              </strong>
            ) : null}
          </p>
        ) : null}
        <TextField
          label="Tema"
          name="theme"
          required
          isFullWidth
          value={theme}
          onChange={setTheme}
          error={feedback.fields.theme}
        />
        <TextField
          label="Início do período"
          name="periodStart"
          type="date"
          required
          value={start}
          onChange={setStart}
          error={feedback.fields.periodStart}
        />
        <TextField
          label="Fim do período"
          name="periodEnd"
          type="date"
          required
          value={end}
          onChange={setEnd}
          error={feedback.fields.periodEnd}
        />
        <TextField
          label="Público-alvo"
          name="targetAudience"
          required
          isFullWidth
          placeholder="Ex.: todos os trabalhadores; setor de produção"
          value={audience}
          onChange={setAudience}
          error={feedback.fields.targetAudience}
        />
        <TextField
          label="Responsável"
          name="responsibleName"
          required
          placeholder="Ex.: Enfermeira do trabalho; SESMT"
          defaultValue={initial?.responsibleName}
          error={feedback.fields.responsibleName}
        />
        <SelectField
          label="Situação"
          name="status"
          defaultValue={initial?.status ?? "planned"}
          options={statusOptions}
          error={feedback.fields.status}
        />
      </FormSection>

      <FormSection title="Planejamento (opcional)">
        <TextAreaField
          label="Objetivo"
          name="objective"
          rows={2}
          defaultValue={initial?.objective}
          error={feedback.fields.objective}
        />
        <TextAreaField
          label="Meta"
          name="goal"
          rows={2}
          defaultValue={initial?.goal}
          error={feedback.fields.goal}
        />
        <TextAreaField
          label="Indicador"
          name="indicator"
          rows={2}
          defaultValue={initial?.indicator}
          error={feedback.fields.indicator}
        />
        <TextAreaField
          label="Observações"
          name="notes"
          rows={2}
          defaultValue={initial?.notes}
          error={feedback.fields.notes}
        />
      </FormSection>

      <FormActions>
        <SubmitButton
          pending={pending}
          label={campaignId ? "Salvar campanha" : "Planejar campanha"}
        />
      </FormActions>
    </form>
  );
}
