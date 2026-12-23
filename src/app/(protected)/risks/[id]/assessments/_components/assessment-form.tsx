"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  AiFillButton,
  AiFilledBadge,
  AiSaveConfirm,
  useAiGenerateWarning,
} from "@/app/(protected)/_ui/ai-review";
import { fillRiskAssessmentAction } from "@/shared/server/actions/pgr/ai-risk-assessment-fill";
import {
  createRiskAssessmentAction,
  updateRiskAssessmentAction,
} from "@/shared/server/actions/pgr/risk-assessments";
import {
  filledAssessmentFields,
  type FilledAssessmentField,
  type FilledRiskAssessment,
} from "@/shared/domains/pgr/ai-risk-assessment-fill";
import { formatDecimalInput } from "@/shared/domains/pgr/decimal";
import { aiFillErrorMessage } from "@/shared/domains/platform/ai-review";
import {
  assessmentCriterionSchema,
  measurementUnitSchema,
  measurementUnitLabel,
} from "@/shared/domains/pgr/risks";
import {
  NR09_CONCLUSIONS,
  NR09_METHOD_SUGGESTIONS,
  nr09ConclusionLabel,
  suggestNr09Conclusion,
} from "@/shared/domains/pgr/nr09";
import {
  computeRiskLevel,
  classify,
  riskClassificationLabel,
  assessmentCriterionLabel,
  uncertaintyDegreeLabel,
  probabilityLabel,
  severityLabel,
  immediateActionErrors,
  riskImmediateActionSchema,
  RISK_IMMEDIATE_ACTION_LABELS,
  type RiskImmediateAction,
  type RiskAssessmentInput,
  type ClassificationBand,
} from "@/shared/domains/pgr/risk-assessment";
import { riskClassificationGuidance } from "@/shared/domains/pgr/methodology";
import type { RiskAssessment } from "@/shared/domains/pgr/control-measure";
import type { ActionError } from "@/shared/server/result";

import { assessmentAfterSave } from "../../../../_ui/after-save";
import { Button } from "../../../../_ui/button";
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

const CRITERION_OPTIONS = assessmentCriterionSchema.options.map((v) => ({
  value: v,
  label: assessmentCriterionLabel(v),
}));
const PROBABILITY_OPTIONS = [1, 2, 3, 4, 5].map((n) => ({
  value: String(n),
  label: `${n} — ${probabilityLabel(n)}`,
}));
const SEVERITY_OPTIONS = [1, 2, 3, 4, 5].map((n) => ({
  value: String(n),
  label: `${n} — ${severityLabel(n)}`,
}));
const UNCERTAINTY_OPTIONS = [0, 1, 2].map((n) => ({
  value: String(n),
  label: `${n} — ${uncertaintyDegreeLabel(n)}`,
}));

// Unidades quantitativas: `qualitative_na` não serve para valor medido (CHECK no banco).
const MEASURED_UNIT_OPTIONS = measurementUnitSchema.options
  .filter((u) => u !== "qualitative_na")
  .map((u) => ({ value: u, label: measurementUnitLabel(u) }));

const CONCLUSION_OPTIONS = NR09_CONCLUSIONS.map((c) => ({
  value: c,
  label: nr09ConclusionLabel(c),
}));

export type AssessmentFormInitial = {
  criterion?: string;
  probability?: number;
  severity?: number;
  uncertaintyDegree?: number;
  toleranceLimit?: string | null;
  assessedAt: string;
  // NR-09 (#39)
  evaluationMethod?: string | null;
  measuredValue?: string | null;
  measuredUnit?: string | null;
  toleranceLimitValue?: string | null;
  nr09Conclusion?: string | null;
  activityInProgress?: boolean | null;
  immediateAction?: string | null;
  immediateActionDescription?: string | null;
};

const ACTIVITY_OPTIONS = [
  { value: "yes", label: "Sim" },
  { value: "no", label: "Não" },
];

const IMMEDIATE_ACTION_OPTIONS = riskImmediateActionSchema.options.map((value) => ({
  value,
  label: RISK_IMMEDIATE_ACTION_LABELS[value],
}));

const DESCRIPTION_LABELS: Record<RiskImmediateAction, string> = {
  activity_stopped: "Descreva a paralisação",
  provisional_measure: "Descreva a medida provisória",
};

function immediateActionChoice(
  askActivity: boolean,
  selected: string,
): RiskImmediateAction | "" {
  if (askActivity) return "provisional_measure";
  return riskImmediateActionSchema.safeParse(selected).data ?? "";
}

function activityAnswer(value: boolean | null | undefined): string {
  if (value === true) return "yes";
  return value === false ? "no" : "";
}

function activityValue(answer: string): boolean | null {
  if (answer === "yes") return true;
  return answer === "no" ? false : null;
}

export function AssessmentForm({
  riskId,
  assessmentId,
  bands,
  configured,
  initial,
  nr09Eligible = false,
  returnTo = null,
  startOnMeasurement = false,
  onSaved,
  secondaryAction,
  submitLabel,
}: {
  riskId: string;
  assessmentId?: string;
  bands: ClassificationBand[];
  configured: boolean;
  initial: AssessmentFormInitial;
  /** Agente do risco é físico/químico/biológico (#39). O servidor recusa o resto. */
  nr09Eligible?: boolean;
  returnTo?: string | null;
  startOnMeasurement?: boolean;
  onSaved?: (assessment: RiskAssessment) => void;
  secondaryAction?: ReactNode;
  submitLabel?: string;
}) {
  const router = useRouter();
  const measuredValueRef = useRef<HTMLDivElement>(null);
  const focusMeasuredValue = useRef(startOnMeasurement);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [filling, startFill] = useTransition();
  const [aiFilled, setAiFilled] = useState<ReadonlySet<FilledAssessmentField>>(new Set());
  const [aiJustification, setAiJustification] = useState<string | null>(null);
  const [criterionKept, setCriterionKept] = useState(false);
  const [pendingInput, setPendingInput] = useState<RiskAssessmentInput | null>(null);

  const [criterion, setCriterion] = useState(initial.criterion ?? "qualitative");
  const [probability, setProbability] = useState(String(initial.probability ?? 1));
  const [severity, setSeverity] = useState(String(initial.severity ?? 1));
  const [uncertaintyDegree, setUncertaintyDegree] = useState(
    String(initial.uncertaintyDegree ?? 0),
  );
  // Bloco NR-09 (#39) — controlado porque a sugestão de conclusão reage aos valores.
  const [evaluationMethod, setEvaluationMethod] = useState(
    initial.evaluationMethod ?? "",
  );
  const [measuredValue, setMeasuredValue] = useState(
    formatDecimalInput(initial.measuredValue),
  );
  const [measuredUnit, setMeasuredUnit] = useState(initial.measuredUnit ?? "");
  const [toleranceLimitValue, setToleranceLimitValue] = useState(
    formatDecimalInput(initial.toleranceLimitValue),
  );
  const [nr09Conclusion, setNr09Conclusion] = useState(initial.nr09Conclusion ?? "");

  const [activityInProgress, setActivityInProgress] = useState(
    activityAnswer(initial.activityInProgress),
  );
  const [immediateAction, setImmediateAction] = useState(initial.immediateAction ?? "");
  const [immediateDescription, setImmediateDescription] = useState(
    initial.immediateActionDescription ?? "",
  );

  const showNr09 = criterion === "quantitative" && nr09Eligible;
  const offerMeasurement = criterion === "qualitative" && nr09Eligible;

  useEffect(() => {
    if (!showNr09 || !focusMeasuredValue.current) return;
    focusMeasuredValue.current = false;
    measuredValueRef.current
      ?.querySelector<HTMLInputElement>('input[name="measuredValue"]')
      ?.focus();
  }, [showNr09]);

  const suggestedConclusion = useMemo(
    () =>
      suggestNr09Conclusion({
        measuredValue,
        measuredUnit: (measuredUnit || null) as never,
        toleranceLimitValue,
      }),
    [measuredValue, measuredUnit, toleranceLimitValue],
  );

  const preview = useMemo(() => {
    const p = Number(probability);
    const s = Number(severity);
    if (
      !Number.isInteger(p) ||
      !Number.isInteger(s) ||
      p < 1 ||
      p > 5 ||
      s < 1 ||
      s > 5
    ) {
      return null;
    }
    const riskLevel = computeRiskLevel(p, s);
    return { riskLevel, result: classify(riskLevel, bands) };
  }, [probability, severity, bands]);

  const result = preview?.result ?? null;
  const askActivity = result === "substantial";
  const showImmediate =
    result === "intolerable" || (askActivity && activityInProgress === "yes");
  const immediateChoice = immediateActionChoice(askActivity, immediateAction);
  const descriptionLabel = immediateChoice
    ? DESCRIPTION_LABELS[immediateChoice]
    : "Descreva a providência";

  function editField(field: FilledAssessmentField, setter: (value: string) => void) {
    return (value: string) => {
      setter(value);
      setAiFilled((prev) => new Set([...prev].filter((f) => f !== field)));
    };
  }

  function chooseMeasurement() {
    focusMeasuredValue.current = true;
    editField("criterion", setCriterion)("quantitative");
  }

  function applyFill(assessment: FilledRiskAssessment) {
    const personChoseMeasurement =
      criterion === "quantitative" && !aiFilled.has("criterion");
    const keepCriterion =
      assessment.criterion === "qualitative" &&
      (measuredValue.trim() !== "" || personChoseMeasurement);
    if (!keepCriterion) setCriterion(assessment.criterion);
    setCriterionKept(keepCriterion);
    setProbability(String(assessment.probability));
    setSeverity(String(assessment.severity));
    if (assessment.evaluationMethod) setEvaluationMethod(assessment.evaluationMethod);
    setAiJustification(assessment.justification);
    setAiFilled(
      new Set(
        filledAssessmentFields(assessment).filter(
          (field) => !(keepCriterion && field === "criterion"),
        ),
      ),
    );
  }

  function fill() {
    setFormError(null);
    startFill(async () => {
      const result = await fillRiskAssessmentAction(riskId);
      if (!result.ok) {
        setFormError(aiFillErrorMessage(result.error));
        return;
      }
      if (!result.data.assessment) {
        setFormError(
          "A IA pgr-e não conseguiu preencher esta avaliação. Detalhe melhor o risco ou preencha manualmente.",
        );
        return;
      }
      applyFill(result.data.assessment);
    });
  }

  const warning = useAiGenerateWarning(fill);

  function aiBadge(field: FilledAssessmentField) {
    return aiFilled.has(field) ? <AiFilledBadge className="mt-1.5" /> : null;
  }

  function applyError(error: ActionError) {
    setErrors(error.fields ?? {});
    setFormError(error.fields ? null : error.message);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const immediate = {
      activityInProgress: askActivity ? activityValue(activityInProgress) : null,
      immediateAction: showImmediate ? immediateChoice : "",
      immediateActionDescription: showImmediate ? immediateDescription : "",
    };
    const input: RiskAssessmentInput = {
      criterion: criterion as RiskAssessmentInput["criterion"],
      probability,
      severity,
      uncertaintyDegree,
      toleranceLimit: String(fd.get("toleranceLimit") ?? ""),
      // Campos NR-09 só viajam no critério quantitativo e para agente elegível.
      evaluationMethod: showNr09 ? evaluationMethod : "",
      measuredValue: showNr09 ? measuredValue : "",
      measuredUnit: showNr09 ? measuredUnit : "",
      toleranceLimitValue: showNr09 ? toleranceLimitValue : "",
      nr09Conclusion: showNr09 ? nr09Conclusion : "",
      assessedAt: String(fd.get("assessedAt") ?? ""),
      activityInProgress: immediate.activityInProgress,
      immediateAction: immediate.immediateAction,
      immediateActionDescription: immediate.immediateActionDescription,
    };
    const immediateErrors = immediateActionErrors(immediate, result);
    if (Object.keys(immediateErrors).length > 0) {
      setErrors(immediateErrors);
      setFormError(null);
      return;
    }
    if (aiFilled.size > 0) {
      setPendingInput(input);
      return;
    }
    save(input);
  }

  function save(input: RiskAssessmentInput) {
    startTransition(async () => {
      const result = assessmentId
        ? await updateRiskAssessmentAction(riskId, assessmentId, input)
        : await createRiskAssessmentAction(riskId, input);
      if (result.ok && onSaved) {
        onSaved(result.data);
        return;
      }
      if (result.ok) {
        router.push(assessmentAfterSave({ riskId, returnTo }));
        router.refresh();
        return;
      }
      setPendingInput(null);
      applyError(result.error);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-[22px]">
      <FormError message={formError} fields={errors} focusOnError pending={pending} />

      {!configured ? (
        <p className="rounded-field border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-[13px] text-amber-800">
          A organização ainda não configurou uma metodologia de risco. A classificação usa
          a <strong>metodologia padrão</strong> até que uma seja definida.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-text-muted text-sm">
          A IA pgr-e sugere critério, probabilidade, severidade e método de avaliação. Com
          resultado de medição, o critério fica quantitativo. Valor medido, limite e
          conclusão da NR-09 ficam com você.
        </p>
        <AiFillButton onClick={warning.request} pending={filling} disabled={pending} />
      </div>

      {aiJustification ? (
        <p
          role="note"
          className="rounded-field border-primary/30 bg-primary/5 text-text-muted border px-3.5 py-2.5 text-[13px]"
        >
          <strong className="text-text">Justificativa da IA pgr-e:</strong>{" "}
          {aiJustification}
        </p>
      ) : null}
      {criterionKept && criterion === "quantitative" ? (
        <p role="note" className="text-xs text-amber-800">
          A IA pgr-e sugeriu o critério qualitativo. O critério ficou quantitativo porque
          você tem resultado de medição.
        </p>
      ) : null}

      <FormSection title="Avaliação do risco (matriz 5×5)">
        <div>
          <SelectField
            label="Critério"
            name="criterion"
            required
            value={criterion}
            onChange={(value) => {
              setCriterionKept(false);
              editField("criterion", setCriterion)(value);
            }}
            disabled={filling}
            options={CRITERION_OPTIONS}
            error={errors.criterion}
          />
          {aiBadge("criterion")}
        </div>
        {offerMeasurement ? (
          <div className="rounded-field border-primary/30 bg-primary/5 flex flex-wrap items-center justify-between gap-3 border px-3.5 py-2.5 sm:col-span-full">
            <p className="text-text-muted text-[13px]">
              Tem o resultado de uma medição (ruído, poeira, fumos)?
            </p>
            <Button
              label="Tenho resultado de medição"
              variant="secondary"
              onClick={chooseMeasurement}
              disabled={filling}
            />
          </div>
        ) : null}
        <TextField
          label="Data da avaliação"
          name="assessedAt"
          type="date"
          required
          defaultValue={initial.assessedAt}
          error={errors.assessedAt}
        />
        <div>
          <SelectField
            label="Probabilidade"
            name="probability"
            required
            value={probability}
            onChange={editField("probability", setProbability)}
            options={PROBABILITY_OPTIONS}
            error={errors.probability}
          />
          {aiBadge("probability")}
        </div>
        <div>
          <SelectField
            label="Severidade"
            name="severity"
            required
            value={severity}
            onChange={editField("severity", setSeverity)}
            options={SEVERITY_OPTIONS}
            error={errors.severity}
          />
          {aiBadge("severity")}
        </div>
        <SelectField
          label="Grau de incerteza"
          name="uncertaintyDegree"
          required
          value={uncertaintyDegree}
          onChange={setUncertaintyDegree}
          options={UNCERTAINTY_OPTIONS}
          error={errors.uncertaintyDegree}
        />
        <TextField
          label="Limite de tolerância (referência normativa)"
          name="toleranceLimit"
          placeholder="Ex.: NR-15 Anexo 1 — 85 dB(A) para 8h"
          defaultValue={initial.toleranceLimit ?? ""}
          error={errors.toleranceLimit}
          isFullWidth
        />
      </FormSection>

      {showNr09 ? (
        <FormSection title="Avaliação quantitativa (NR-09)" columns={3}>
          <p className="text-text-subtle text-xs sm:col-span-full">
            Item 9.4.3 da NR-09 — registre o método, a medição e o limite. A conclusão é
            sua: o sistema apenas sugere quando há valor e limite comparáveis.
          </p>
          <div className="sm:col-span-full">
            <TextField
              label="Método de avaliação"
              name="evaluationMethod"
              value={evaluationMethod}
              onChange={editField("evaluationMethod", setEvaluationMethod)}
              suggestions={NR09_METHOD_SUGGESTIONS}
              placeholder="Ex.: NHO-01 (ruído)"
              error={errors.evaluationMethod}
              isFullWidth
            />
            {aiBadge("evaluationMethod")}
          </div>
          <div ref={measuredValueRef}>
            <TextField
              label="Valor medido"
              name="measuredValue"
              value={measuredValue}
              onChange={setMeasuredValue}
              placeholder="Ex.: 87,5"
              isMono
              error={errors.measuredValue}
            />
          </div>
          <SelectField
            label="Unidade da medição"
            name="measuredUnit"
            value={measuredUnit}
            onChange={setMeasuredUnit}
            options={MEASURED_UNIT_OPTIONS}
            emptyLabel="— selecione —"
            error={errors.measuredUnit}
          />
          <TextField
            label="Limite de tolerância (valor)"
            name="toleranceLimitValue"
            value={toleranceLimitValue}
            onChange={setToleranceLimitValue}
            placeholder="Ex.: 85"
            isMono
            error={errors.toleranceLimitValue}
          />
          <SelectField
            label="Conclusão (informada pelo profissional)"
            name="nr09Conclusion"
            value={nr09Conclusion}
            onChange={setNr09Conclusion}
            options={CONCLUSION_OPTIONS}
            emptyLabel="— não informada —"
            error={errors.nr09Conclusion}
            isFullWidth
          />
          {suggestedConclusion ? (
            <p
              role="note"
              className="rounded-field border border-amber-300/60 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 sm:col-span-full"
            >
              Sugestão do sistema:{" "}
              <strong>{nr09ConclusionLabel(suggestedConclusion)}</strong> (comparação
              entre valor medido e limite). Confirme, altere ou ignore — o que vale é a
              sua conclusão.{" "}
              {nr09Conclusion !== suggestedConclusion ? (
                <button
                  type="button"
                  onClick={() => setNr09Conclusion(suggestedConclusion)}
                  className="font-semibold underline"
                >
                  Usar sugestão
                </button>
              ) : null}
            </p>
          ) : null}
        </FormSection>
      ) : null}

      <section className="glass-card animate-fade-slide-up grid gap-4 rounded-[20px] p-5 sm:grid-cols-2 sm:p-6">
        <div className="flex flex-col">
          <span className="text-text-subtle font-mono text-[11px] tracking-[0.14em] uppercase">
            Nível de risco (calculado)
          </span>
          <span className="text-text text-2xl font-bold">
            {preview ? preview.riskLevel : "—"}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-text-subtle font-mono text-[11px] tracking-[0.14em] uppercase">
            Classificação (prevista)
          </span>
          <span className="text-text text-lg font-semibold">
            {preview ? riskClassificationLabel(preview.result) : "—"}
          </span>
          {preview ? (
            <p className="text-text-subtle text-[13px]">
              {riskClassificationGuidance(preview.result)}
            </p>
          ) : null}
        </div>
      </section>

      {askActivity || showImmediate ? (
        <FormSection title="Providência imediata">
          {askActivity ? (
            <SelectField
              label="A atividade já está em andamento?"
              name="activityInProgress"
              required
              value={activityInProgress}
              onChange={setActivityInProgress}
              options={ACTIVITY_OPTIONS}
              emptyLabel="— selecione —"
              error={errors.activityInProgress}
            />
          ) : null}
          {showImmediate ? (
            <>
              <p className="text-text-muted text-[13px] sm:col-span-full">
                {askActivity
                  ? "Atividade em andamento: registre a medida provisória adotada até a medida definitiva."
                  : "Risco intolerável: registre a paralisação da atividade ou uma medida provisória antes de salvar."}
              </p>
              {askActivity ? (
                <p className="text-text text-[13px] font-semibold sm:col-span-full">
                  Providência: medida provisória
                </p>
              ) : (
                <SelectField
                  label="Providência"
                  name="immediateAction"
                  required
                  value={immediateChoice}
                  onChange={setImmediateAction}
                  options={IMMEDIATE_ACTION_OPTIONS}
                  emptyLabel="— selecione —"
                  error={errors.immediateAction}
                />
              )}
              <TextAreaField
                label={descriptionLabel}
                name="immediateActionDescription"
                required
                rows={3}
                value={immediateDescription}
                onChange={setImmediateDescription}
                error={errors.immediateActionDescription}
              />
            </>
          ) : null}
        </FormSection>
      ) : null}

      <FieldError message={errors._} />
      <FormActions>
        {secondaryAction ?? (
          <CancelLink href={assessmentAfterSave({ riskId, returnTo })} />
        )}
        <SubmitButton
          pending={pending}
          label={
            submitLabel ??
            (assessmentId
              ? "Salvar alterações"
              : startOnMeasurement
                ? "Salvar medição"
                : "Criar avaliação")
          }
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
