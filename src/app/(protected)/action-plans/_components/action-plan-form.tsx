"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";

import {
  ACTION_PLAN_PRIORITY_LABELS,
  ACTION_PLAN_TYPE_LABELS,
  actionPlanCreateSchema,
  actionPlanUpdateSchema,
  type ActionPlanCreateInput,
  type ActionPlanUpdateInput,
} from "@/shared/domains/safety/action-plan";
import { ORIGIN_TYPE_LABELS } from "@/shared/domains/safety/action-plan-origin";
import {
  createActionPlanAction,
  updateActionPlanAction,
} from "@/shared/server/actions/safety/action-plans";
import { searchRiskOptionsAction } from "@/shared/server/actions/pgr/risks";

import { Combobox } from "../../_ui/combobox";
import { SectionLoadError } from "../../_ui/section-load-error";

import {
  FieldError,
  fieldClass,
  FieldLabel,
  FormActions,
  FormError,
  RequiredFields,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
  useFieldRequired,
} from "../../_ui/form";

type Option = { value: string; label: string };

export type ActionPlanFormInitial = {
  type: string | null;
  what: string;
  why: string;
  who: string;
  where: string;
  when: string | null;
  how: string;
  howMuch: string | null;
  priority: number | null;
};

/** Campo montado à mão (select sem opção vazia, número com centavos): mesma marca de obrigatório. */
function Field({
  label,
  name,
  error,
  children,
}: {
  label: string;
  name: string;
  error?: string;
  children: React.ReactNode;
}) {
  const required = useFieldRequired(name);
  return (
    <label className="flex flex-col">
      <FieldLabel label={label} required={required} />
      {children}
      <FieldError message={error} />
    </label>
  );
}

function ActionPlanFormFields({
  id,
  fixedOrigin,
  presetOrigin,
  incidentOptions,
  incidentOptionsFailed = false,
  initial,
}: {
  id?: string;
  /** Em edição, a origem é imutável — mostrada apenas como leitura. */
  fixedOrigin?: { typeLabel: string; label: string } | null;
  /**
   * Criação a partir de uma origem já escolhida (NOB-110, F6b: comunicação da Medicina ao PGR).
   * A origem aparece só como leitura e vai no envio.
   */
  presetOrigin?: { type: "medical_communication"; id: string; label: string } | null;
  /** Incidentes como origem (lista curta). Riscos usam a busca no servidor (G-21). */
  incidentOptions: Option[];
  /** A leitura dos incidentes falhou: o seletor diz isso em vez de parecer vazio. */
  incidentOptionsFailed?: boolean;
  initial: ActionPlanFormInitial;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [originType, setOriginType] = useState<"risk" | "incident">("risk");
  const [originId, setOriginId] = useState("");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const str = (name: string) => {
      const v = (fd.get(name) as string | null)?.trim();
      return v ? v : undefined;
    };
    const howMuchRaw = str("howMuch");
    const priorityRaw = str("priority");

    const content = {
      type: str("type") as "corrective" | "preventive" | undefined,
      what: (fd.get("what") as string) ?? "",
      why: (fd.get("why") as string) ?? "",
      who: (fd.get("who") as string) ?? "",
      where: (fd.get("where") as string) ?? "",
      when: str("when"),
      how: (fd.get("how") as string) ?? "",
      howMuch: howMuchRaw != null ? Number(howMuchRaw) : undefined,
      priority: priorityRaw != null ? Number(priorityRaw) : undefined,
    };

    startTransition(async () => {
      let result;
      if (id) {
        result = await updateActionPlanAction(id, content as ActionPlanUpdateInput);
      } else {
        const origin = presetOrigin
          ? { originType: presetOrigin.type, originId: presetOrigin.id }
          : { originType, originId };
        if (!origin.originId) {
          setFormError(null);
          setErrors({ originId: "Selecione a origem do plano." });
          return;
        }
        result = await createActionPlanAction({
          ...origin,
          ...content,
        } as ActionPlanCreateInput);
      }
      if (result.ok) {
        setFormError(null);
        setErrors({});
        router.push(id ? `/action-plans/${id}` : `/action-plans/${result.data.id}`);
        router.refresh();
      } else {
        setErrors(result.error.fields ?? {});
        setFormError(result.error.fields ? null : result.error.message);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-2xl flex-col gap-5">
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <section className="glass-card grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
        {presetOrigin && !id ? (
          <div className="sm:col-span-2">
            <span className="text-text-muted text-sm font-semibold">Origem</span>
            <p className="text-text text-sm">
              {`${ORIGIN_TYPE_LABELS[presetOrigin.type]}: ${presetOrigin.label}`}
            </p>
          </div>
        ) : id ? (
          <div className="sm:col-span-2">
            <span className="text-text-muted text-sm font-semibold">Origem</span>
            <p className="text-text text-sm">
              {fixedOrigin
                ? `${fixedOrigin.typeLabel}: ${fixedOrigin.label}`
                : "Origem removida"}
            </p>
          </div>
        ) : (
          <>
            <Field label="Tipo de origem" name="originType" error={errors.originType}>
              <select
                name="originType"
                aria-required
                value={originType}
                onChange={(e) => {
                  setOriginType(e.target.value as "risk" | "incident");
                  setOriginId("");
                }}
                className={fieldClass}
              >
                <option value="risk">{ORIGIN_TYPE_LABELS.risk}</option>
                <option value="incident">{ORIGIN_TYPE_LABELS.incident}</option>
              </select>
            </Field>
            {originType === "risk" ? (
              // G-21 (F8 · P11): risco de origem com busca no servidor, sem teto de 100.
              <Combobox
                label="Origem"
                name="originId"
                value={originId}
                onChange={setOriginId}
                search={searchRiskOptionsAction}
                placeholder="Digite parte da descrição do risco"
                emptyMessage="Nenhum risco cadastrado no escritório."
                error={errors.originId}
              />
            ) : (
              <SelectField
                label="Origem"
                name="originId"
                value={originId}
                onChange={setOriginId}
                options={incidentOptions}
                emptyLabel={
                  incidentOptionsFailed ? "— incidentes não carregados —" : undefined
                }
                error={errors.originId}
              />
            )}
            {originType === "incident" && incidentOptionsFailed ? (
              <div className="sm:col-span-2">
                <SectionLoadError what="os incidentes" retryHref="/action-plans/new" />
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="glass-card grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
        <TextAreaField
          label="O quê"
          name="what"
          rows={2}
          defaultValue={initial.what}
          error={errors.what}
        />
        <TextAreaField
          label="Por quê"
          name="why"
          rows={2}
          defaultValue={initial.why}
          error={errors.why}
        />
        <TextField
          label="Quem"
          name="who"
          defaultValue={initial.who}
          error={errors.who}
        />
        <TextField
          label="Onde"
          name="where"
          defaultValue={initial.where}
          error={errors.where}
        />
        <TextAreaField
          label="Como"
          name="how"
          rows={2}
          defaultValue={initial.how}
          error={errors.how}
        />
        <TextField
          label="Quando (prazo)"
          name="when"
          type="date"
          defaultValue={initial.when}
          error={errors.when}
        />
        <Field label="Quanto custa (R$)" name="howMuch" error={errors.howMuch}>
          <input
            name="howMuch"
            type="number"
            step="0.01"
            defaultValue={initial.howMuch ?? ""}
            className={fieldClass}
          />
        </Field>
        <SelectField
          label="Tipo"
          name="type"
          defaultValue={initial.type}
          options={Object.entries(ACTION_PLAN_TYPE_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
          error={errors.type}
        />
        <SelectField
          label="Prioridade"
          name="priority"
          defaultValue={initial.priority != null ? String(initial.priority) : ""}
          emptyLabel="— sem prioridade —"
          options={Object.entries(ACTION_PLAN_PRIORITY_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
          error={errors.priority}
        />
      </section>

      <FormActions>
        <SubmitButton pending={pending} label={id ? "Salvar" : "Criar plano"} />
      </FormActions>
    </form>
  );
}

/**
 * Obrigatórios ("*" e `aria-required`) derivados do schema (G-20): criação exige a
 * origem e os 5 campos do 5W2H; a edição, só o 5W2H.
 */
export function ActionPlanForm(props: Parameters<typeof ActionPlanFormFields>[0]) {
  return (
    <RequiredFields schema={props.id ? actionPlanUpdateSchema : actionPlanCreateSchema}>
      <ActionPlanFormFields {...props} />
    </RequiredFields>
  );
}
