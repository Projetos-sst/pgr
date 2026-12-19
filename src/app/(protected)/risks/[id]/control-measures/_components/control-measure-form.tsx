"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";

import {
  AiFillButton,
  AiFilledBadge,
  AiSaveConfirm,
  useAiGenerateWarning,
} from "@/app/(protected)/_ui/ai-review";
import { fillControlMeasureAction } from "@/shared/server/actions/pgr/ai-control-measures";
import {
  createControlMeasureAction,
  updateControlMeasureAction,
} from "@/shared/server/actions/pgr/control-measures";
import {
  applyControlMeasureFill,
  type ControlMeasureFillField,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";
import {
  controlLevelSchema,
  controlLevelLabel,
  controlMeasureStatusSchema,
  isMeasureMissingRequiredPlanFields,
  isModeratePlusClassification,
  measureStatusLabel,
  type ControlMeasureInput,
} from "@/shared/domains/pgr/control-measure";
import { formatDecimalInput } from "@/shared/domains/pgr/decimal";
import {
  riskClassificationLabel,
  type RiskClassification,
} from "@/shared/domains/pgr/methodology";
import { aiFillErrorMessage } from "@/shared/domains/platform/ai-review";
import type { ActionError } from "@/shared/server/result";

import {
  CancelLink,
  FieldError,
  FormActions,
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "../../../../_ui/form";
import { controlMeasureAfterSave } from "../../../../_ui/after-save";
import { ResponsibleField } from "./responsible-field";

const CONTROL_LEVEL_OPTIONS = controlLevelSchema.options.map((v) => ({
  value: v,
  label: controlLevelLabel(v),
}));

const MEASURE_STATUS_OPTIONS = controlMeasureStatusSchema.options.map((v) => ({
  value: v,
  label: measureStatusLabel(v),
}));

const PLAN_FIELD_CONFIG: {
  field: ControlMeasureFillField;
  label: string;
  requiredWhenApplicable: boolean;
}[] = [
  {
    field: "actionWhat",
    label: "Ação a implementar (o quê)",
    requiredWhenApplicable: true,
  },
  {
    field: "actionWhy",
    label: "Por que a medida é necessária",
    requiredWhenApplicable: false,
  },
  { field: "actionHow", label: "Como será implementada", requiredWhenApplicable: true },
  {
    field: "actionTracking",
    label: "Formas de acompanhamento",
    requiredWhenApplicable: false,
  },
  {
    field: "actionMeasurement",
    label: "Aferição de resultados",
    requiredWhenApplicable: false,
  },
  { field: "monitoring", label: "Monitoramento", requiredWhenApplicable: false },
];

const EMPTY_MEASURE_MESSAGE =
  "A IA não encontrou uma medida para este nível. Preencha manualmente ou tente outro nível.";

export type ControlMeasureFormInitial = {
  controlLevel?: string;
  applicable?: boolean;
  status?: string | null;
  justification?: string | null;
  monitoring?: string | null;
  actionWhat?: string | null;
  actionWhy?: string | null;
  actionHow?: string | null;
  actionTracking?: string | null;
  actionMeasurement?: string | null;
  actionResponsible?: string | null;
  actionDeadline?: string | null;
  actionCost?: string | null;
};

export function ControlMeasureForm({
  riskId,
  measureId,
  initial,
  companyId = null,
  lockLevel = false,
  riskClassification = null,
  returnTo = null,
}: {
  riskId: string;
  measureId?: string;
  initial: ControlMeasureFormInitial;
  /** Empresa do risco (pelo GES): as sugestões de responsável são os funcionários dela. */
  companyId?: string | null;
  lockLevel?: boolean;
  /** Classificação vigente do risco (`null` = sem avaliação) — define se prazo/responsável são exigidos. */
  riskClassification?: RiskClassification | null;
  /** Caminho interno já validado (`safeReturnTo`) de quem pediu a medida (ex.: o PGR). */
  returnTo?: string | null;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [filling, startFill] = useTransition();
  const submitting = useRef(false);

  const [controlLevel, setControlLevel] = useState(
    initial.controlLevel ?? CONTROL_LEVEL_OPTIONS[0].value,
  );
  const [applicable, setApplicable] = useState(initial.applicable ?? false);
  const [status, setStatus] = useState(initial.status ?? "");
  const [plan, setPlan] = useState<Record<ControlMeasureFillField, string>>({
    actionWhat: initial.actionWhat ?? "",
    actionWhy: initial.actionWhy ?? "",
    actionHow: initial.actionHow ?? "",
    actionTracking: initial.actionTracking ?? "",
    actionMeasurement: initial.actionMeasurement ?? "",
    monitoring: initial.monitoring ?? "",
  });
  const [deadline, setDeadline] = useState(initial.actionDeadline ?? "");
  const [aiFilled, setAiFilled] = useState<ReadonlySet<ControlMeasureFillField>>(
    new Set(),
  );
  const [deadlineFromAi, setDeadlineFromAi] = useState(false);
  const [filledOnce, setFilledOnce] = useState(false);
  const [pendingInput, setPendingInput] = useState<ControlMeasureInput | null>(null);

  const planRef = useRef(plan);
  const deadlineRef = useRef(deadline);
  const levelRef = useRef(controlLevel);
  const requestRef = useRef(0);
  const touchedApplicableRef = useRef(false);

  // #42: mesma regra do repositório, avaliada antes do submit. O servidor continua a autoridade.
  const requiresOwnership =
    applicable && isModeratePlusClassification(riskClassification);

  function changeLevel(value: string) {
    levelRef.current = value;
    setControlLevel(value);
  }

  function writePlan(next: Record<ControlMeasureFillField, string>) {
    planRef.current = next;
    setPlan(next);
  }

  function editPlanField(field: ControlMeasureFillField, value: string) {
    writePlan({ ...planRef.current, [field]: value });
    setAiFilled((prev) => new Set([...prev].filter((f) => f !== field)));
  }

  function writeDeadline(value: string) {
    deadlineRef.current = value;
    setDeadline(value);
  }

  function editDeadline(value: string) {
    writeDeadline(value);
    setDeadlineFromAi(false);
  }

  function fill() {
    setFormError(null);
    const requestedLevel = levelRef.current;
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    const focus = { controlLevel: requestedLevel, status, ...planRef.current };
    startFill(async () => {
      const result = await fillControlMeasureAction(riskId, focus);
      if (levelRef.current !== requestedLevel || requestRef.current !== requestId) {
        return;
      }
      if (!result.ok) {
        setFormError(aiFillErrorMessage(result.error));
        return;
      }
      if (!result.data.measure) {
        setFormError(EMPTY_MEASURE_MESSAGE);
        return;
      }
      const applied = applyControlMeasureFill(planRef.current, result.data.measure);
      writePlan(applied.values);
      setAiFilled((prev) => new Set([...prev, ...applied.filledFields]));
      const suggested = result.data.suggestedDeadline;
      if (suggested && deadlineRef.current.trim() === "") {
        writeDeadline(suggested);
        setDeadlineFromAi(true);
      }
      setFilledOnce(true);
      if (!measureId && !touchedApplicableRef.current) setApplicable(true);
    });
  }

  const warning = useAiGenerateWarning(fill);

  function aiBadge(field: ControlMeasureFillField) {
    return aiFilled.has(field) ? <AiFilledBadge className="mt-1.5" /> : null;
  }

  function applyError(error: ActionError) {
    setErrors(error.fields ?? {});
    setFormError(error.fields ? null : error.message);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fd = new FormData(event.currentTarget);
    const str = (k: string) => String(fd.get(k) ?? "");
    const level = controlLevelSchema.safeParse(controlLevel);
    if (!level.success) {
      setFormError(null);
      setErrors({ controlLevel: "Selecione o nível NR-01." });
      return;
    }
    const responsible = str("actionResponsible");
    const input: ControlMeasureInput = {
      controlLevel: level.data,
      applicable,
      status: controlMeasureStatusSchema.safeParse(status).data,
      justification: str("justification"),
      monitoring: plan.monitoring,
      actionWhat: plan.actionWhat,
      actionWhy: plan.actionWhy,
      actionHow: plan.actionHow,
      actionTracking: plan.actionTracking,
      actionMeasurement: plan.actionMeasurement,
      actionResponsible: responsible,
      actionDeadline: deadline,
      actionCost: str("actionCost"),
    };
    const ownership = {
      applicable,
      actionResponsible: responsible,
      actionDeadline: deadline,
    };
    if (isMeasureMissingRequiredPlanFields(ownership, riskClassification)) {
      setFormError(null);
      setErrors({
        ...(ownership.actionResponsible
          ? {}
          : {
              actionResponsible:
                "Informe o responsável: exigido para risco moderado ou superior.",
            }),
        ...(ownership.actionDeadline
          ? {}
          : {
              actionDeadline: "Informe o prazo: exigido para risco moderado ou superior.",
            }),
      });
      return;
    }
    if (aiFilled.size > 0) {
      setPendingInput(input);
      return;
    }
    save(input);
  }

  function save(input: ControlMeasureInput) {
    if (submitting.current) return;
    submitting.current = true;
    startTransition(async () => {
      const result = measureId
        ? await updateControlMeasureAction(riskId, measureId, input)
        : await createControlMeasureAction(riskId, input);
      if (result.ok) {
        router.push(controlMeasureAfterSave({ riskId, returnTo }));
        router.refresh();
        return;
      }
      setPendingInput(null);
      submitting.current = false;
      applyError(result.error);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-[22px]">
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      <FormSection title="Medida de controle (NR-01)">
        <SelectField
          label="Nível NR-01"
          name="controlLevel"
          required
          value={controlLevel}
          onChange={changeLevel}
          options={CONTROL_LEVEL_OPTIONS}
          disabled={lockLevel}
          error={errors.controlLevel}
        />
        <SelectField
          label="Status da medida"
          name="status"
          value={status}
          onChange={setStatus}
          options={MEASURE_STATUS_OPTIONS}
          emptyLabel="— Automático pelo nível do risco —"
          error={errors.status}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-full">
          <p className="text-text-muted text-sm">
            Escolha o nível e o status e a IA pgr-e sugere a ação, o acompanhamento e o
            prazo pela classificação do risco.
          </p>
          <AiFillButton onClick={warning.request} pending={filling} disabled={pending} />
        </div>
        <label className="flex items-center gap-2 sm:col-span-full">
          <input
            type="checkbox"
            checked={applicable}
            onChange={(e) => {
              touchedApplicableRef.current = true;
              setApplicable(e.target.checked);
            }}
            className="h-4 w-4"
          />
          <span className="text-text-muted text-[13px] font-semibold">
            Medida aplicável a este risco
          </span>
        </label>
        <p className="text-text-subtle text-xs sm:col-span-full">
          {lockLevel
            ? "O nível não pode ser alterado; crie/exclua medidas para mudar de nível. "
            : ""}
          Status em automático aplica a regra padrão (trivial/tolerável → Manter; moderado
          ou superior → Introduzida).
        </p>
      </FormSection>

      <FormSection title="Plano de ação 5W2H">
        {PLAN_FIELD_CONFIG.map(({ field, label, requiredWhenApplicable }) => (
          <div key={field}>
            <TextAreaField
              label={label}
              name={field}
              value={plan[field]}
              onChange={(value) => editPlanField(field, value)}
              required={requiredWhenApplicable ? applicable : undefined}
              rows={2}
              error={errors[field]}
              isFullWidth={false}
            />
            {aiBadge(field)}
          </div>
        ))}

        {requiresOwnership && riskClassification ? (
          <p
            role="note"
            className="rounded-field border border-amber-300/60 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 sm:col-span-full"
          >
            Risco {riskClassificationLabel(riskClassification).toLowerCase()}: responsável
            e prazo são obrigatórios para medida aplicável.
          </p>
        ) : null}

        <ResponsibleField
          defaultValue={initial.actionResponsible ?? ""}
          required={requiresOwnership}
          error={errors.actionResponsible}
          companyId={companyId}
        />
        <div>
          <TextField
            label="Prazo para execução"
            name="actionDeadline"
            type="date"
            value={deadline}
            onChange={editDeadline}
            required={requiresOwnership}
            error={errors.actionDeadline}
          />
          {deadlineFromAi && riskClassification ? (
            <p className="text-text-subtle mt-1.5 text-xs">
              Prazo sugerido pela classificação do risco (
              {riskClassificationLabel(riskClassification).toLowerCase()}). Você pode
              alterar.
            </p>
          ) : null}
          {filledOnce && riskClassification === null ? (
            <p className="text-text-subtle mt-1.5 text-xs">
              Prazo não sugerido: o risco ainda não tem avaliação.
            </p>
          ) : null}
        </div>
        <TextField
          label="Custo estimado (R$)"
          name="actionCost"
          defaultValue={formatDecimalInput(initial.actionCost)}
          placeholder="Ex.: 1.500,00"
          isMono
          error={errors.actionCost}
        />
        <p className="text-text-subtle text-xs sm:col-span-full">
          Motivo e custo completam o 5W2H do PGR (&ldquo;por quê&rdquo; e
          &ldquo;quanto&rdquo;). Em branco, o documento imprime &ldquo;não
          informado&rdquo;.
        </p>
      </FormSection>

      <FormSection title="Quando não aplicável">
        <TextAreaField
          label="Justificativa"
          name="justification"
          defaultValue={initial.justification}
          rows={2}
          error={errors.justification}
        />
      </FormSection>

      <FieldError message={errors._} />
      <FormActions>
        <CancelLink href={returnTo ?? `/risks/${riskId}/control-measures`} />
        <SubmitButton
          pending={pending}
          disabled={filling}
          label={measureId ? "Salvar alterações" : "Criar medida"}
        />
      </FormActions>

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
