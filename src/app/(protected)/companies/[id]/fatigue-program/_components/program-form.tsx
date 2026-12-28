"use client";

import { useState, type FormEvent } from "react";

import {
  FATIGUE_MIN_GROUP_SIZE_DEFAULT,
  FATIGUE_MIN_GROUP_SIZE_FLOOR,
  FATIGUE_SCOPE_LABELS,
  FATIGUE_SCOPES,
  type FatigueScope,
} from "@/shared/domains/medicine/fatigue-program";
import { pathDescriber } from "@/shared/domains/medicine/form-feedback";
import { saveFatigueProgramAction } from "@/shared/server/actions/medicine/fatigue-program";

import {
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
    enabled: "Programa ativo",
    objective: "Objetivo",
    scope: "Público-alvo",
    targetGesIds: "GES do público-alvo",
    periodStart: "Início do período",
    periodEnd: "Fim do período",
    minGroupSize: "Grupo mínimo dos agregados",
  },
});

const SLOTS = [
  "objective",
  "scope",
  "targetGesIds",
  "periodStart",
  "periodEnd",
  "minGroupSize",
] as const;

/**
 * Configuração do programa de fadiga pelo médico coordenador (NOB-142). Só estrutura: objetivo,
 * público-alvo, período e grupo mínimo dos agregados; nenhum critério clínico.
 */
export function ProgramForm({
  companyId,
  ges,
  initial,
}: {
  companyId: string;
  ges: { id: string; name: string }[];
  initial: {
    enabled: boolean;
    objective: string;
    scope: FatigueScope;
    targetGesIds: string[];
    periodStart: string;
    periodEnd: string | null;
    minGroupSize: number;
  } | null;
}) {
  const { pending, feedback, run } = useActionFeedback({ describe });
  const [scope, setScope] = useState<FatigueScope>(initial?.scope ?? "company");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const text = (key: string) => (fd.get(key) as string | null) ?? "";
    run(
      () =>
        saveFatigueProgramAction(companyId, {
          enabled: fd.get("enabled") === "on",
          objective: text("objective"),
          scope,
          targetGesIds: scope === "ges" ? fd.getAll("targetGesIds") : [],
          periodStart: text("periodStart"),
          periodEnd: text("periodEnd"),
          minGroupSize: text("minGroupSize"),
        }),
      { slots: SLOTS },
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={feedback.formError} details={feedback.details} />
      <FormSection
        title={initial ? "Configuração do programa" : "Configurar programa"}
        description="Só o médico coordenador do PCMSO desta empresa configura. O sistema não traz escala, escore nem classificação de fadiga."
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="enabled"
            defaultChecked={initial?.enabled ?? true}
          />
          Programa ativo (desligado: não recebe novos check-ins; o histórico fica)
        </label>
        <TextAreaField
          label="Objetivo"
          name="objective"
          defaultValue={initial?.objective}
          required
          isFullWidth
          error={feedback.fields.objective}
        />
        <SelectField
          label="Público-alvo"
          name="scope"
          value={scope}
          onChange={(value) => setScope(value as FatigueScope)}
          options={FATIGUE_SCOPES.map((value) => ({
            value,
            label: FATIGUE_SCOPE_LABELS[value],
          }))}
          required
          error={feedback.fields.scope}
        />
        <TextField
          label="Grupo mínimo dos agregados (trabalhadores)"
          name="minGroupSize"
          type="number"
          defaultValue={String(initial?.minGroupSize ?? FATIGUE_MIN_GROUP_SIZE_DEFAULT)}
          required
          error={feedback.fields.minGroupSize}
          placeholder={`mínimo ${FATIGUE_MIN_GROUP_SIZE_FLOOR}`}
        />
        {scope === "ges" ? (
          <fieldset className="flex flex-col gap-1 text-sm sm:col-span-2">
            <legend className="font-semibold">GES do público-alvo</legend>
            {ges.length === 0 ? (
              <p className="text-text-subtle">Esta empresa não tem GES cadastrado.</p>
            ) : (
              ges.map((g) => (
                <label key={g.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="targetGesIds"
                    value={g.id}
                    defaultChecked={initial?.targetGesIds.includes(g.id)}
                  />
                  {g.name}
                </label>
              ))
            )}
            {feedback.fields.targetGesIds ? (
              <p role="alert" className="text-danger text-xs">
                {feedback.fields.targetGesIds}
              </p>
            ) : null}
          </fieldset>
        ) : null}
        <TextField
          label="Início do período"
          name="periodStart"
          type="date"
          defaultValue={initial?.periodStart}
          required
          error={feedback.fields.periodStart}
        />
        <TextField
          label="Fim do período (opcional)"
          name="periodEnd"
          type="date"
          defaultValue={initial?.periodEnd}
          error={feedback.fields.periodEnd}
        />
      </FormSection>
      <SubmitButton pending={pending} label="Salvar programa" />
    </form>
  );
}
