"use client";
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AiFillButton,
  AiFilledBadge,
  AiSaveConfirm,
  useAiGenerateWarning,
} from "@/app/(protected)/_ui/ai-review";
import {
  PGR_TEXTS_FILL_FIELDS,
  applyPgrTextsFill,
  type PgrTextsFillField,
  type PgrTextsFillValues,
} from "@/shared/domains/pgr/ai-pgr-texts-fill";
import type {
  PgrDocxTextFieldGroup,
  PgrDocxTextVersionInput,
} from "@/shared/domains/pgr/pgr-docx/text-overrides";
import { aiFillErrorMessage } from "@/shared/domains/platform/ai-review";
import { fillPgrTextsAction } from "@/shared/server/actions/pgr/ai-pgr-texts-fill";
import { savePgrDocxTextVersionAction } from "@/shared/server/actions/pgr/pgr-docx-texts";
import {
  FormError,
  FormSection,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../_ui/form";

type Sections = Record<string, Record<string, string>>;

function sectionsOf(form: FormData, groups: PgrDocxTextFieldGroup[]): Sections {
  const sections: Sections = {};
  for (const group of groups) {
    sections[group.section] = Object.fromEntries(
      group.fields.map((field) => [
        field.name.slice(group.section.length + 1),
        String(form.get(field.name) ?? ""),
      ]),
    );
  }
  return sections;
}

function fillFieldOf(name: string): PgrTextsFillField | undefined {
  return PGR_TEXTS_FILL_FIELDS.find((field) => name === `texts.${field}`);
}

function fillValues(
  groups: PgrDocxTextFieldGroup[],
  pick: "value" | "standard",
): PgrTextsFillValues {
  const texts = groups.find((group) => group.section === "texts")?.fields ?? [];
  const values: PgrTextsFillValues = { introduction: "", objective: "" };
  for (const field of texts) {
    const key = fillFieldOf(field.name);
    if (key) values[key] = field[pick];
  }
  return values;
}

const FIELD_NAMES: Record<PgrTextsFillField, string> = {
  introduction: "a introdução",
  objective: "o fim do objetivo",
};

function fillSummary(filled: PgrTextsFillField[]): string {
  const kept = PGR_TEXTS_FILL_FIELDS.filter((field) => !filled.includes(field));
  const done = filled.map((field) => FIELD_NAMES[field]).join(" e ");
  const keptText = kept.map((field) => FIELD_NAMES[field]).join(" e ");
  if (filled.length === 0)
    return "A IA pgr-e não adaptou nenhum texto: os dois já tinham sido alterados.";
  if (kept.length === 0) return `A IA pgr-e adaptou ${done}. Revise antes de salvar.`;
  return `A IA pgr-e adaptou ${done}. Manteve ${keptText}, que já tinha sido alterado.`;
}

export function PgrDocxTextsForm({
  pgrId,
  groups,
}: {
  pgrId: string;
  groups: PgrDocxTextFieldGroup[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [filling, startFill] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [ai, setAi] = useState<{
    values: PgrTextsFillValues;
    filled: ReadonlySet<PgrTextsFillField>;
    scope: string | null;
    status: string | null;
  }>(() => ({
    values: fillValues(groups, "value"),
    filled: new Set(),
    scope: null,
    status: null,
  }));
  const [pendingInput, setPendingInput] = useState<PgrDocxTextVersionInput | null>(null);

  function editAiField(field: PgrTextsFillField, value: string) {
    setAi((prev) => ({
      ...prev,
      values: { ...prev.values, [field]: value },
      filled: new Set([...prev.filled].filter((f) => f !== field)),
    }));
  }

  const standard = fillValues(groups, "standard");
  const canFill = PGR_TEXTS_FILL_FIELDS.some(
    (field) => ai.values[field].trim() === standard[field].trim(),
  );

  function fill() {
    setError(null);
    setAi((prev) => ({ ...prev, status: null }));
    startFill(async () => {
      const result = await fillPgrTextsAction(pgrId);
      if (!result.ok) {
        setError(aiFillErrorMessage(result.error));
        return;
      }
      const texts = result.data.texts;
      if (!texts) {
        setError(
          "A IA pgr-e não conseguiu adaptar os textos. Preencha a atividade da empresa e os GES do PGR ou edite os textos manualmente.",
        );
        return;
      }
      setAi((prev) => {
        const applied = applyPgrTextsFill(prev.values, standard, texts);
        return {
          values: applied.values,
          filled: new Set([...prev.filled, ...applied.filled]),
          scope: applied.filled.includes("objective") ? texts.objectiveScope : prev.scope,
          status: fillSummary(applied.filled),
        };
      });
    });
  }

  const warning = useAiGenerateWarning(fill);

  function save(input: PgrDocxTextVersionInput) {
    start(async () => {
      const result = await savePgrDocxTextVersionAction(pgrId, input);
      setPendingInput(null);
      setError(result.ok ? null : result.error.message);
      setSaved(result.ok ? `Versão ${result.data.version} salva.` : null);
      if (!result.ok) return;
      setAi((prev) => ({ ...prev, filled: new Set(), status: null }));
      router.refresh();
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input: PgrDocxTextVersionInput = {
      reason: String(form.get("reason") ?? ""),
      overrides: sectionsOf(form, groups),
    };
    if (ai.filled.size > 0) {
      setPendingInput(input);
      return;
    }
    save(input);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <FormError message={error} />
      {saved ? (
        <p role="status" className="text-accent-green text-sm font-semibold">
          {saved}
        </p>
      ) : null}
      {groups.map((group) => (
        <FormSection
          key={group.section}
          title={group.title}
          description={group.description}
          columns={group.section === "texts" ? 1 : 2}
        >
          {group.section === "texts" ? (
            <div className="glass-panel rounded-card flex flex-wrap items-center justify-between gap-3 p-4">
              <p className="text-text-muted text-sm">
                {canFill || ai.filled.size > 0
                  ? "A IA pgr-e adapta a introdução e o fim do objetivo à atividade da empresa, à unidade e aos GES deste PGR. As alíneas da NR-01 ficam como estão, e texto já alterado não é sobrescrito."
                  : "A introdução e o objetivo já foram alterados neste PGR. A IA pgr-e não sobrescreve texto editado."}
              </p>
              <AiFillButton
                onClick={warning.request}
                pending={filling}
                disabled={pending || !canFill}
              />
              {ai.status ? (
                <p aria-live="polite" className="text-text w-full text-sm">
                  {ai.status}
                </p>
              ) : null}
            </div>
          ) : null}
          {group.fields.map((field) => {
            const label = field.changed ? `${field.label} (alterado)` : field.label;
            const aiField =
              group.section === "texts" ? fillFieldOf(field.name) : undefined;
            if (aiField) {
              return (
                <div key={field.name}>
                  <TextAreaField
                    name={field.name}
                    label={label}
                    value={ai.values[aiField]}
                    onChange={(value) => editAiField(aiField, value)}
                    rows={8}
                  />
                  {ai.filled.has(aiField) ? <AiFilledBadge className="mt-1.5" /> : null}
                  {aiField === "objective" && ai.filled.has(aiField) && ai.scope ? (
                    <p className="text-text-muted mt-1 text-xs whitespace-pre-line">
                      A IA pgr-e escreveu só o fim do objetivo; o restante segue o texto
                      padrão da NR-01. Trecho escrito pela IA: {ai.scope}
                    </p>
                  ) : null}
                </div>
              );
            }
            return group.section === "texts" ? (
              <TextAreaField
                key={field.name}
                name={field.name}
                label={label}
                defaultValue={field.value}
                rows={8}
              />
            ) : (
              <TextField
                key={field.name}
                name={field.name}
                label={label}
                defaultValue={field.value}
              />
            );
          })}
        </FormSection>
      ))}
      <FormSection
        title="Registro da alteração"
        description="Cada salvamento cria uma versão nova. As versões anteriores ficam no histórico."
        columns={1}
      >
        <TextField name="reason" label="Motivo da alteração" required />
      </FormSection>
      <SubmitButton pending={pending} label="Salvar nova versão dos textos" />
      {warning.modal}
      <AiSaveConfirm
        open={pendingInput !== null}
        pending={pending}
        onConfirm={() => pendingInput && save(pendingInput)}
        onCancel={() => setPendingInput(null)}
      />
    </form>
  );
}
