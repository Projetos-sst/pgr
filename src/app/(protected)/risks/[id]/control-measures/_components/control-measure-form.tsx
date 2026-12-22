"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";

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
  CONTROL_MEASURE_FILL_FIELDS,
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
import {
  DEADLINE_JUSTIFICATION_MESSAGE,
  deadlineHint,
  deadlineNeedsJustification,
  measureDeadlineDays,
} from "@/shared/domains/pgr/control-measure-deadline";
import { dateInSaoPaulo, formatCivilDate } from "@/shared/dates";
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
import { TextButton } from "../../../../_ui/text-button";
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

const STALE_FILL_MESSAGE =
  "O nível ou o status mudou durante o preenchimento. Clique de novo em Preencher com IA pgr-e.";

const NOTHING_TO_FILL_MESSAGE =
  "Todos os campos do plano já têm texto seu. Apague o que quer que a IA pgr-e refaça.";

type FillStatus = { tone: "info" | "error"; text: string };

type FilledFor = { level: string; status: string };

function levelLabel(level: string): string {
  const parsed = controlLevelSchema.safeParse(level);
  return parsed.success ? controlLevelLabel(parsed.data) : level;
}

function fillSummary(
  filledCount: number,
  deadline: string | null,
  markedApplicable: boolean,
): string {
  const parts = [
    filledCount > 0 ? `${filledCount} campo(s) preenchido(s)` : null,
    deadline ? `prazo sugerido para ${deadline.split("-").reverse().join("/")}` : null,
    markedApplicable ? "medida marcada como aplicável" : null,
  ].filter((part): part is string => part !== null);
  if (parts.length === 0)
    return "A IA pgr-e não mudou nada: os campos já tinham texto seu.";
  return `${parts.join(", ")}. Revise abaixo antes de salvar.`;
}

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
  deadlineJustification?: string | null;
  deadlineChangedAt?: Date | string | null;
};

function changedOnLabel(changedAt: Date | string | null | undefined): string | null {
  if (!changedAt) return null;
  const civil = dateInSaoPaulo(changedAt);
  return civil ? formatCivilDate(civil, "br") : null;
}

export function ControlMeasureForm({
  riskId,
  measureId,
  initial,
  companyId = null,
  lockLevel = false,
  riskClassification = null,
  suggestedDeadline = null,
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
  suggestedDeadline?: string | null;
  /** Caminho interno já validado (`safeReturnTo`) de quem pediu a medida (ex.: o PGR). */
  returnTo?: string | null;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const submitting = useRef(false);
  const [filling, startFill] = useTransition();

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
  const [deadline, setDeadline] = useState(
    initial.actionDeadline ??
      (measureId || !initial.applicable ? "" : (suggestedDeadline ?? "")),
  );
  const [deadlineJustification, setDeadlineJustification] = useState("");
  const [aiFilled, setAiFilled] = useState<ReadonlySet<ControlMeasureFillField>>(
    new Set(),
  );
  const [deadlineFromAi, setDeadlineFromAi] = useState(false);
  const [filledOnce, setFilledOnce] = useState(false);
  const [fillStatus, setFillStatus] = useState<FillStatus | null>(null);
  const [filledFor, setFilledFor] = useState<FilledFor | null>(null);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [pendingInput, setPendingInput] = useState<ControlMeasureInput | null>(null);

  const planRef = useRef(plan);
  const deadlineRef = useRef(deadline);
  const levelRef = useRef(controlLevel);
  const statusRef = useRef(status);
  const touchedApplicableRef = useRef(false);
  const aiFilledRef = useRef<ReadonlySet<ControlMeasureFillField>>(aiFilled);
  const deadlineFromAiRef = useRef(false);

  function writeAiFilled(next: ReadonlySet<ControlMeasureFillField>) {
    aiFilledRef.current = next;
    setAiFilled(next);
  }

  function writeDeadlineFromAi(next: boolean) {
    deadlineFromAiRef.current = next;
    setDeadlineFromAi(next);
  }

  const hasDeadlineRule = measureDeadlineDays(riskClassification) !== null;
  const justificationNeeded = deadlineNeedsJustification({
    submitted: deadline,
    suggested: deadlineFromAi ? deadline : applicable ? suggestedDeadline : null,
    stored: initial.actionDeadline ?? null,
    isUpdate: Boolean(measureId),
  });
  const changedOn = measureId ? changedOnLabel(initial.deadlineChangedAt) : null;
  const suggestedLabel =
    applicable && suggestedDeadline ? formatCivilDate(suggestedDeadline, "br") : null;
  const baseDeadlineHint = deadlineHint(riskClassification);
  const systemDeadlineHint =
    baseDeadlineHint && suggestedLabel
      ? `${baseDeadlineHint} Data sugerida: ${suggestedLabel}.`
      : baseDeadlineHint;
  const canRestoreSuggested =
    suggestedLabel !== null && !deadlineFromAi && deadline !== suggestedDeadline;
  const justificationLabel =
    deadline && suggestedLabel && !measureId
      ? `Por que trocar ${suggestedLabel} por ${formatCivilDate(deadline, "br")}?`
      : "Justificativa da troca ou da remoção do prazo";
  const deadlineHintId = useId();
  const deadlineChangedId = useId();
  const deadlineDescribedBy =
    [systemDeadlineHint ? deadlineHintId : "", changedOn ? deadlineChangedId : ""]
      .filter(Boolean)
      .join(" ") || undefined;

  // #42: mesma regra do repositório, avaliada antes do submit. O servidor continua a autoridade.
  const requiresOwnership =
    applicable && isModeratePlusClassification(riskClassification);

  function changeLevel(value: string) {
    levelRef.current = value;
    setControlLevel(value);
    clearFillNotes();
  }

  function changeStatus(value: string) {
    statusRef.current = value;
    setStatus(value);
    clearFillNotes();
  }

  function clearFillNotes() {
    setFillStatus(null);
    setAiNote(null);
  }

  function writePlan(next: Record<ControlMeasureFillField, string>) {
    planRef.current = next;
    setPlan(next);
  }

  function editPlanField(field: ControlMeasureFillField, value: string) {
    writePlan({ ...planRef.current, [field]: value });
    writeAiFilled(new Set([...aiFilledRef.current].filter((f) => f !== field)));
  }

  function writeDeadline(value: string) {
    deadlineRef.current = value;
    setDeadline(value);
  }

  function toggleApplicable(next: boolean) {
    touchedApplicableRef.current = true;
    setApplicable(next);
    if (measureId || !suggestedDeadline || deadlineFromAiRef.current) return;
    if (next && deadlineRef.current === "") writeDeadline(suggestedDeadline);
    if (!next && deadlineRef.current === suggestedDeadline) writeDeadline("");
  }

  function editDeadline(value: string) {
    writeDeadline(value);
    writeDeadlineFromAi(false);
  }

  function hasRoomToFill(): boolean {
    const deadlineOpen =
      hasDeadlineRule && (deadlineRef.current.trim() === "" || deadlineFromAiRef.current);
    return (
      deadlineOpen ||
      CONTROL_MEASURE_FILL_FIELDS.some(
        (field) => planRef.current[field].trim() === "" || aiFilledRef.current.has(field),
      )
    );
  }

  function fill() {
    if (!hasRoomToFill()) {
      setFillStatus({ tone: "info", text: NOTHING_TO_FILL_MESSAGE });
      return;
    }
    setFillStatus(null);
    const requestedLevel = levelRef.current;
    const requestedStatus = statusRef.current;
    const focus = {
      controlLevel: requestedLevel,
      status: requestedStatus,
      ...planRef.current,
    };
    startFill(async () => {
      const result = await fillControlMeasureAction(riskId, focus);
      if (levelRef.current !== requestedLevel || statusRef.current !== requestedStatus) {
        setFillStatus({ tone: "error", text: STALE_FILL_MESSAGE });
        return;
      }
      if (!result.ok) {
        setFillStatus({ tone: "error", text: aiFillErrorMessage(result.error) });
        return;
      }
      if (!result.data.measure) {
        setFillStatus({ tone: "error", text: EMPTY_MEASURE_MESSAGE });
        return;
      }
      const applied = applyControlMeasureFill(
        planRef.current,
        result.data.measure,
        aiFilledRef.current,
      );
      writePlan(applied.values);
      writeAiFilled(new Set(applied.filledFields));
      const suggested = result.data.suggestedDeadline;
      const fillDeadline =
        suggested !== null &&
        (deadlineRef.current.trim() === "" || deadlineFromAiRef.current);
      if (fillDeadline) {
        writeDeadline(suggested);
        writeDeadlineFromAi(true);
      }
      const markApplicable = !measureId && !touchedApplicableRef.current && !applicable;
      if (markApplicable) setApplicable(true);
      setFilledOnce(true);
      setFilledFor({ level: requestedLevel, status: requestedStatus });
      setAiNote(result.data.measure.justification ?? null);
      setFillStatus({
        tone: "info",
        text: fillSummary(
          applied.filledFields.length,
          fillDeadline ? suggested : null,
          markApplicable,
        ),
      });
    });
  }

  const warning = useAiGenerateWarning(fill);
  const staleFill =
    filledFor !== null &&
    aiFilled.size > 0 &&
    (filledFor.level !== controlLevel || filledFor.status !== status);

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
      deadlineJustification: justificationNeeded ? deadlineJustification : "",
      actionCost: str("actionCost"),
    };
    if (justificationNeeded && deadlineJustification.trim() === "") {
      setFormError(null);
      setErrors({ deadlineJustification: DEADLINE_JUSTIFICATION_MESSAGE });
      return;
    }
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
      submitting.current = false;
      setPendingInput(null);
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
          onChange={changeStatus}
          options={MEASURE_STATUS_OPTIONS}
          emptyLabel="— Automático pelo nível do risco —"
          error={errors.status}
        />
        <div className="flex flex-col gap-2 sm:col-span-full">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-text-muted max-w-[560px] text-sm">
              Escolha o nível e o status. A IA pgr-e lê o perigo, as fontes, o GES e a
              classificação deste risco e completa o plano 5W2H, mantendo o que você já
              escreveu. O prazo vem da classificação do risco.
            </p>
            <AiFillButton
              onClick={warning.request}
              pending={filling}
              disabled={pending}
            />
          </div>
          <p
            role="status"
            aria-live="polite"
            className={`text-xs ${fillStatus?.tone === "error" ? "text-danger" : "text-text-muted"}`}
          >
            {filling
              ? `Montando a medida de nível ${levelLabel(controlLevel)} para este risco. Pode levar até 1 minuto.`
              : (fillStatus?.text ?? "")}
          </p>
          {staleFill && filledFor ? (
            <p role="note" className="text-xs text-amber-800">
              O plano foi sugerido para o nível {levelLabel(filledFor.level)}
              {filledFor.status !== status ? " e outro status" : ""}. Clique em Preencher
              com IA pgr-e para refazer os campos que ainda têm o selo da IA.
            </p>
          ) : null}
          {aiNote && !staleFill ? (
            <p
              role="note"
              className="rounded-field border-primary/30 bg-primary/5 text-text-muted border px-3.5 py-2.5 text-[13px]"
            >
              <strong className="text-text">Observação da IA pgr-e:</strong> {aiNote}
            </p>
          ) : null}
        </div>
        <label className="flex items-center gap-2 sm:col-span-full">
          <input
            type="checkbox"
            checked={applicable}
            onChange={(e) => toggleApplicable(e.target.checked)}
            className="accent-primary h-4 w-4 shrink-0"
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
              autoGrow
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
            describedBy={deadlineDescribedBy}
          />
          {systemDeadlineHint ? (
            <p id={deadlineHintId} className="text-text-subtle mt-1.5 text-xs">
              {systemDeadlineHint}
            </p>
          ) : null}
          {canRestoreSuggested && suggestedDeadline ? (
            <TextButton
              label="Usar prazo padrão"
              onClick={() => editDeadline(suggestedDeadline)}
            />
          ) : null}
          {filledOnce && !deadline && riskClassification === null ? (
            <p className="text-text-subtle mt-1.5 text-xs">
              Prazo não sugerido: o risco ainda não tem avaliação.
            </p>
          ) : null}
          {changedOn ? (
            <p id={deadlineChangedId} className="text-text-subtle mt-1.5 text-xs">
              Prazo alterado em {changedOn}
              {initial.deadlineJustification ? `: ${initial.deadlineJustification}` : ""}
            </p>
          ) : null}
        </div>
        {justificationNeeded ? (
          <TextAreaField
            label={justificationLabel}
            name="deadlineJustification"
            required
            rows={2}
            value={deadlineJustification}
            onChange={setDeadlineJustification}
            error={errors.deadlineJustification}
          />
        ) : null}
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
