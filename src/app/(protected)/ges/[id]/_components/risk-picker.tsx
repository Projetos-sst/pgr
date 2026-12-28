"use client";

import { useState } from "react";

import {
  MAX_SUGGESTIONS,
  type KnownRisk,
  type SelectedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import { OBSERVED_RISKS, riskKey } from "@/shared/domains/pgr/risk-agent-catalog";
import {
  riskAgentTypeLabel,
  riskAgentTypeSchema,
  type RiskAgentType,
} from "@/shared/domains/pgr/risks";

import { Button } from "../../../_ui/button";
import { CheckboxGroupField } from "../../../_ui/checkbox-group";
import { SelectField, TextField } from "../../../_ui/form";

const AGENT_OPTIONS = riskAgentTypeSchema.options.map((value) => ({
  value,
  label: riskAgentTypeLabel(value),
}));

const GROUP_LAYOUT =
  "mt-3 [&_legend]:sr-only [&_fieldset>div]:grid-cols-2 xl:[&_fieldset>div]:grid-cols-3";

function catalogHazards(agentType: RiskAgentType): readonly string[] {
  return OBSERVED_RISKS.find((group) => group.agentType === agentType)?.hazards ?? [];
}

export function RiskPicker({
  knownRisks,
  selected,
  onChange,
  disabled = false,
}: {
  knownRisks: readonly KnownRisk[];
  selected: readonly SelectedRisk[];
  onChange: (next: SelectedRisk[]) => void;
  disabled?: boolean;
}) {
  const [extras, setExtras] = useState<SelectedRisk[]>([]);
  const [draftGroup, setDraftGroup] = useState("");
  const [draftName, setDraftName] = useState("");
  const [errors, setErrors] = useState<{ group?: string; name?: string }>({});
  const [customOpen, setCustomOpen] = useState(false);
  const [unmarkedNotice, setUnmarkedNotice] = useState(false);

  const knownKeys = new Set(knownRisks.map((risk) => riskKey(risk)));
  const selectedKeys = new Set(selected.map((risk) => riskKey(risk)));
  const limitReached = selected.length >= MAX_SUGGESTIONS;
  const visibleGroups = riskAgentTypeSchema.options.filter(
    (agentType) =>
      catalogHazards(agentType).length > 0 ||
      extras.some((risk) => risk.agentType === agentType),
  );

  function optionsOf(agentType: RiskAgentType): SelectedRisk[] {
    return [
      ...catalogHazards(agentType).map((hazard) => ({ agentType, hazard })),
      ...extras.filter((risk) => risk.agentType === agentType),
    ];
  }

  function repeatedIn(agentType: RiskAgentType, hazard: string): boolean {
    const key = riskKey({ agentType, hazard });
    return (
      knownKeys.has(key) || optionsOf(agentType).some((risk) => riskKey(risk) === key)
    );
  }

  function changeGroup(agentType: RiskAgentType, values: string[]) {
    const next = new Set(values);
    const current = new Set(
      selected
        .filter((risk) => risk.agentType === agentType)
        .map((risk) => riskKey(risk)),
    );
    const kept = selected.filter(
      (risk) => risk.agentType !== agentType || next.has(riskKey(risk)),
    );
    const added = optionsOf(agentType).filter((risk) => {
      const key = riskKey(risk);
      return next.has(key) && !current.has(key);
    });
    const result = [...kept, ...added];
    if (result.length > MAX_SUGGESTIONS) return;
    onChange(result);
  }

  function include() {
    const parsed = riskAgentTypeSchema.safeParse(draftGroup);
    const hazard = draftName.trim();
    const groupError = parsed.success ? undefined : "Escolha o grupo do agente.";
    const nameError =
      hazard === ""
        ? "Informe o nome do risco."
        : parsed.success && repeatedIn(parsed.data, hazard)
          ? "Esse risco já está na lista."
          : undefined;
    setErrors({ group: groupError, name: nameError });
    if (!parsed.success || nameError) {
      setCustomOpen(true);
      return;
    }

    const risk: SelectedRisk = { agentType: parsed.data, hazard };
    setExtras((previous) => [...previous, risk]);
    setDraftName("");
    setCustomOpen(true);
    setUnmarkedNotice(limitReached);
    if (!limitReached) onChange([...selected, risk]);
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h3 className="text-text text-base font-semibold">Riscos observados no local</h3>
        <p className="text-text-muted mt-1 text-sm">
          Marque o que você viu e a IA detalha só esses. Sem marcar nada, ela escolhe os
          riscos pelo contexto do GES.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-text-muted text-sm">
          {`${selected.length} de ${MAX_SUGGESTIONS} marcados`}
        </p>
        {selected.length > 0 ? (
          <Button
            label="Limpar seleção"
            variant="secondary"
            disabled={disabled}
            onClick={() => onChange([])}
          />
        ) : null}
      </div>

      {limitReached ? (
        <p role="status" className="text-text-muted text-sm">
          {`Limite de ${MAX_SUGGESTIONS} riscos por geração. Gere e salve estes, depois marque os outros.`}
        </p>
      ) : null}

      {visibleGroups.map((agentType) => {
        const marked = selected.filter((risk) => risk.agentType === agentType);
        const values = marked.map((risk) => riskKey(risk));
        return (
          <details
            key={agentType}
            open={extras.some((risk) => risk.agentType === agentType) || undefined}
            className="glass-panel rounded-card p-3"
          >
            <summary className="text-text cursor-pointer text-sm font-semibold">
              {riskAgentTypeLabel(agentType)}
              <span className="text-text-muted ml-2 font-normal">
                {`${marked.length} ${marked.length === 1 ? "marcado" : "marcados"}`}
              </span>
            </summary>
            <div className={GROUP_LAYOUT}>
              <CheckboxGroupField
                legend={riskAgentTypeLabel(agentType)}
                name={`risk-${agentType}`}
                disabled={disabled}
                values={values}
                onChange={(next) => changeGroup(agentType, next)}
                options={optionsOf(agentType).map((risk) => {
                  const key = riskKey(risk);
                  const known = knownKeys.has(key);
                  return {
                    value: key,
                    label: known ? `${risk.hazard} (já cadastrado)` : risk.hazard,
                    disabled:
                      disabled || known || (limitReached && !selectedKeys.has(key)),
                  };
                })}
              />
            </div>
          </details>
        );
      })}

      <details
        open={customOpen}
        onToggle={(event) => setCustomOpen(event.currentTarget.open)}
        className="glass-panel rounded-card p-3"
      >
        <summary className="text-text cursor-pointer text-sm font-semibold">
          Incluir risco fora da lista
        </summary>
        <fieldset disabled={disabled} className="mt-3 min-w-0">
          <legend className="sr-only">Risco fora da lista</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="Grupo do agente"
              name="riskGroup"
              value={draftGroup}
              onChange={setDraftGroup}
              options={AGENT_OPTIONS}
              emptyLabel="— escolha o grupo —"
              error={errors.group}
            />
            <TextField
              label="Nome do risco"
              name="riskName"
              value={draftName}
              onChange={setDraftName}
              error={errors.name}
            />
          </div>
          <div className="mt-3">
            <Button
              label="Incluir na lista"
              variant="secondary"
              disabled={disabled}
              onClick={include}
            />
          </div>
          {unmarkedNotice ? (
            <p role="status" className="text-text-muted mt-3 text-sm">
              {`Incluído na lista sem marcar: o limite de ${MAX_SUGGESTIONS} já foi atingido.`}
            </p>
          ) : null}
        </fieldset>
      </details>
    </div>
  );
}
