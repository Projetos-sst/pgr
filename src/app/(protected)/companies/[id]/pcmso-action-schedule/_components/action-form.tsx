"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import {
  ACTION_CATEGORIES,
  CATEGORY_LABELS,
  CATEGORY_SOURCES,
  EXAM_SCOPES,
  NOMINAL_EXAM_TYPES,
  ON_DEMAND_SCHEDULE_EXAM_TYPES,
  SOURCE_LABELS,
  type ActionCategory,
  type ActionSourceKind,
} from "@/shared/domains/medicine/action-schedule";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { EXAM_TYPE_LABELS } from "@/shared/domains/pgr/health-exams";
import {
  createScheduleActionAction,
  updateScheduleActionAction,
} from "@/shared/server/actions/medicine/pcmso-action-schedule";

import {
  FieldError,
  FormActions,
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextAreaField,
} from "../../../../_ui/form";
import { useActionFeedback } from "../../../../_ui/use-action-feedback";

const describe = pathDescriber({
  fields: {
    category: "Categoria",
    sourceKind: "Fonte do realizado",
    examType: "Tipo de exame",
    examScope: "Escopo do exame",
    healthCampaignId: "Campanha",
    what: "O quê",
    who: "Quem",
    how: "Como",
    where: "Onde",
    why: "Por quê",
    plannedMonths: "Meses programados",
    notes: "Observações",
  },
});

const SCOPE_LABELS = { clinical: "Clínico", complementary: "Complementar" } as const;

export type ActionFormDefaults = {
  id: string;
  what: string;
  who: string;
  how: string;
  where: string;
  why: string;
  notes: string | null;
  plannedMonths: string[];
};

/**
 * Ação 5W1H do cronograma. Na criação: categoria, fonte do realizado (só as que valem para a
 * categoria), exame ou campanha e meses. Na alteração: textos sempre; meses só em rascunho
 * (depois da aprovação, mudança de mês é reprogramação).
 */
export function ActionForm({
  companyId,
  cycleId,
  months,
  campaigns,
  editing,
  monthsEditable,
}: {
  companyId: string;
  cycleId: string;
  months: readonly { key: string; label: string }[];
  campaigns: readonly { id: string; label: string }[];
  editing?: ActionFormDefaults;
  monthsEditable: boolean;
}) {
  const router = useRouter();
  const { pending, feedback, run } = useActionFeedback({ describe });
  const [category, setCategory] = useState<ActionCategory>("educational");
  const sources = CATEGORY_SOURCES[category];
  const [source, setSource] = useState<ActionSourceKind>(sources[0]);
  const effectiveSource = sources.includes(source) ? source : sources[0];
  const [selected, setSelected] = useState<string[]>(
    editing?.plannedMonths.map((m) => m.slice(0, 7)) ?? [],
  );
  const examSource =
    effectiveSource === "nominal_exams" || effectiveSource === "on_demand_exams";
  const showMonths = !examSource && monthsEditable;
  const cycleUrl = `/companies/${companyId}/pcmso-action-schedule/${cycleId}`;

  function toggle(key: string) {
    setSelected((list) =>
      list.includes(key) ? list.filter((m) => m !== key) : [...list, key].sort(),
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const texts = {
      what: fd.get("what"),
      who: fd.get("who"),
      how: fd.get("how"),
      where: fd.get("where"),
      why: fd.get("why"),
      notes: fd.get("notes"),
    };
    if (editing) {
      run(
        () =>
          updateScheduleActionAction(editing.id, {
            ...texts,
            ...(monthsEditable ? { plannedMonths: selected } : {}),
          }),
        { slots: Object.keys(describeFields) },
      );
      return;
    }
    run(
      () =>
        createScheduleActionAction(cycleId, {
          ...texts,
          category,
          sourceKind: effectiveSource,
          examType: examSource ? fd.get("examType") : null,
          examScope: effectiveSource === "nominal_exams" ? fd.get("examScope") : null,
          healthCampaignId:
            effectiveSource === "health_campaign" ? fd.get("healthCampaignId") : null,
          plannedMonths: examSource ? [] : selected,
        }),
      {
        slots: Object.keys(describeFields),
        refresh: false,
        onOk: (ok) => router.push(`${cycleUrl}/actions/${ok.data.id}`),
      },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4 text-sm">
      <FormError message={feedback.formError} details={feedback.details} />
      {!editing ? (
        <FormSection title="Tipo da ação" columns={2}>
          <SelectField
            label="Categoria"
            name="category"
            required
            value={category}
            onChange={(v) => setCategory(v as ActionCategory)}
            options={ACTION_CATEGORIES.map((c) => ({
              value: c,
              label: CATEGORY_LABELS[c],
            }))}
            error={feedback.fields.category}
          />
          <SelectField
            label="Fonte do realizado"
            name="sourceKind"
            required
            value={effectiveSource}
            onChange={(v) => setSource(v as ActionSourceKind)}
            options={sources.map((s) => ({ value: s, label: SOURCE_LABELS[s] }))}
            error={feedback.fields.sourceKind}
          />
          {examSource ? (
            <SelectField
              label="Tipo de exame"
              name="examType"
              required
              options={(effectiveSource === "nominal_exams"
                ? NOMINAL_EXAM_TYPES
                : ON_DEMAND_SCHEDULE_EXAM_TYPES
              ).map((t) => ({ value: t, label: EXAM_TYPE_LABELS[t] }))}
              error={feedback.fields.examType}
            />
          ) : null}
          {effectiveSource === "nominal_exams" ? (
            <SelectField
              label="Escopo do exame"
              name="examScope"
              required
              options={EXAM_SCOPES.filter((s) =>
                category === "complementary_exams"
                  ? s === "complementary"
                  : s === "clinical",
              ).map((s) => ({ value: s, label: SCOPE_LABELS[s] }))}
              error={feedback.fields.examScope}
            />
          ) : null}
          {effectiveSource === "health_campaign" ? (
            campaigns.length ? (
              <SelectField
                label="Campanha vinculada"
                name="healthCampaignId"
                required
                options={[...campaigns].map((c) => ({ value: c.id, label: c.label }))}
                error={feedback.fields.healthCampaignId}
              />
            ) : (
              <p role="note" className="text-accent-amber-strong text-xs font-semibold">
                Nenhuma campanha cadastrada na empresa. Cadastre a campanha antes de
                vincular.
              </p>
            )
          ) : null}
        </FormSection>
      ) : null}
      <FormSection title="5W1H" columns={2}>
        <TextAreaField
          label="O quê"
          name="what"
          required
          rows={2}
          defaultValue={editing?.what}
          error={feedback.fields.what}
        />
        <TextAreaField
          label="Quem"
          name="who"
          required
          rows={2}
          defaultValue={editing?.who}
          error={feedback.fields.who}
        />
        <TextAreaField
          label="Como"
          name="how"
          required
          rows={2}
          defaultValue={editing?.how}
          error={feedback.fields.how}
        />
        <TextAreaField
          label="Onde"
          name="where"
          required
          rows={2}
          defaultValue={editing?.where}
          error={feedback.fields.where}
        />
        <TextAreaField
          label="Por quê"
          name="why"
          required
          rows={2}
          defaultValue={editing?.why}
          error={feedback.fields.why}
        />
        <TextAreaField
          label="Observações (opcional)"
          name="notes"
          rows={2}
          defaultValue={editing?.notes}
          error={feedback.fields.notes}
        />
      </FormSection>
      {showMonths ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-text font-semibold">Quando (meses programados)</legend>
          <p className="text-text-subtle text-xs">
            Sem mês marcado, a ação fica &quot;a definir&quot;. Depois da aprovação, os
            meses não mudam: registre uma reprogramação.
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {months.map((m) => (
              <label key={m.key} className="flex items-center gap-1 font-mono text-xs">
                <input
                  type="checkbox"
                  checked={selected.includes(m.key)}
                  onChange={() => toggle(m.key)}
                />
                {m.label}
              </label>
            ))}
          </div>
          <FieldError message={feedback.fields.plannedMonths} />
        </fieldset>
      ) : examSource && !editing ? (
        <p className="text-text-subtle text-xs">
          {effectiveSource === "nominal_exams"
            ? "Os meses vêm das metas por trabalhador, congeladas na aprovação da programação."
            : "Sob demanda: sem mês programado; o realizado é a contagem dos exames registrados."}
        </p>
      ) : null}
      <FormActions>
        <SubmitButton
          pending={pending}
          label={editing ? "Salvar ação" : "Cadastrar ação"}
        />
      </FormActions>
    </form>
  );
}

const describeFields = {
  category: 1,
  sourceKind: 1,
  examType: 1,
  examScope: 1,
  healthCampaignId: 1,
  what: 1,
  who: 1,
  how: 1,
  where: 1,
  why: 1,
  plannedMonths: 1,
  notes: 1,
};
