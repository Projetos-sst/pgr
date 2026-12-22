import Link from "next/link";

import {
  controlLevelLabel,
  measureStateLabel,
  exposureTimeLabel,
  measurementUnitLabel,
  formatMeasurement,
  nr09ConclusionLabel,
  epiNeutralizationLabel,
  ergonomicAdequacyText,
  formatCampaignPeriod,
  NO_ERGONOMIC_EVALUATION_LABEL,
  PSYCHOSOCIAL_AGGREGATE_LABEL,
  isNr09EligibleAgent,
  riskPlanState,
  riskPlanStateGuidance,
  type ConsolidatedRisk,
} from "@/shared/domains/pgr/pgr-consolidated";
import {
  riskClassificationLabel,
  riskClassificationGuidance,
  riskClassificationSchema,
} from "@/shared/domains/pgr/methodology";
import { formatDecimalInput } from "@/shared/domains/pgr/decimal";
import { formatCivilDate } from "@/shared/dates";
import {
  measureReviewDate,
  measureReviewText,
} from "@/shared/domains/pgr/control-measure-deadline";
import { RISK_IMMEDIATE_ACTION_LABELS } from "@/shared/domains/pgr/risk-assessment";

import { MeasureStatusBadge } from "../../../risks/[id]/control-measures/_components/measure-status-badge";
import { PlanCoverageBadge, STATE_CLASS } from "./plan-coverage-badge";
import { withReturnTo } from "../../../_ui/return-to";
import {
  inventoryReturnTo,
  measurementLink,
  MeasureActions,
  RiskActionBar,
} from "./risk-actions";

export function formatSeverity(sev: number | null | undefined): string {
  if (!sev) return "—";
  if (sev >= 4) return "Alta";
  if (sev === 3) return "Média";
  return "Baixa";
}

export function formatProbability(prob: number | null | undefined): string {
  if (!prob) return "—";
  if (prob >= 5) return "Frequente";
  if (prob === 4) return "Provável";
  if (prob === 3) return "Ocasional";
  if (prob === 2) return "Pouco provável";
  return "Rara";
}

function detailItems(risk: ConsolidatedRisk): [string, string | null][] {
  const assessment = risk.assessment;
  return [
    ["Perigo", risk.hazard],
    ["Severidade", assessment ? formatSeverity(assessment.severity) : null],
    ["Probabilidade", assessment ? formatProbability(assessment.probability) : null],
    ["Fontes geradoras", risk.sources],
    ["Propagação", risk.propagation],
    [
      "Tempo de exposição",
      risk.exposureTime ? exposureTimeLabel(risk.exposureTime) : null,
    ],
    ["Possíveis lesões", risk.possibleInjuries],
    ["Cód. agente nocivo (eSocial)", risk.noxiousAgentCode],
    [
      "Unidade de medida",
      risk.measurementUnit ? measurementUnitLabel(risk.measurementUnit) : null,
    ],
    ["Concentração/intensidade", formatDecimalInput(risk.concentrationIntensity)],
    ["Método de avaliação (NR-09)", assessment?.evaluationMethod ?? null],
    [
      "Resultado medido (NR-09)",
      formatMeasurement(assessment?.measuredValue, assessment?.measuredUnit ?? null) ??
        (isNr09EligibleAgent(risk.agentType) ? "Sem medição registrada" : null),
    ],
    [
      "Limite de tolerância (NR-09)",
      formatMeasurement(
        assessment?.toleranceLimitValue,
        assessment?.measuredUnit ?? null,
      ),
    ],
    [
      "Conclusão (NR-09)",
      assessment?.nr09Conclusion ? nr09ConclusionLabel(assessment.nr09Conclusion) : null,
    ],
  ];
}

function ErgonomicSection({ risk }: { risk: ConsolidatedRisk }) {
  const ergonomic = risk.ergonomic;
  if (!ergonomic) {
    return (
      <p className="text-text-subtle mt-1 text-xs">{NO_ERGONOMIC_EVALUATION_LABEL}</p>
    );
  }
  const psychosocial = ergonomic.psychosocial;
  const period = psychosocial
    ? formatCampaignPeriod(psychosocial.startsAt, psychosocial.endsAt)
    : "";
  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="text-text-subtle flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span>
          Data: <strong className="text-text">{ergonomic.assessedAt}</strong>
        </span>
        <span>
          Responsável:{" "}
          <strong className="text-text">{ergonomic.responsible ?? "—"}</strong>
        </span>
        <span>
          Método: <strong className="text-text">{ergonomic.method ?? "—"}</strong>
        </span>
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
        {ergonomic.dimensions.map((d) => (
          <div key={d.dimension} className="flex min-w-0 gap-1.5">
            <dt className="text-text-subtle font-medium">{d.label}:</dt>
            <dd className="text-text min-w-0 font-semibold wrap-anywhere">
              {ergonomicAdequacyText(d.adequacy)}
              {d.notes ? (
                <span className="text-text-subtle font-normal"> — {d.notes}</span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {ergonomic.notes ? (
        <p className="text-text-subtle text-xs">{ergonomic.notes}</p>
      ) : null}
      {psychosocial ? (
        <div className="rounded-card border border-black/5 bg-white/60 p-3">
          <p className="text-text-muted text-xs font-bold">
            {PSYCHOSOCIAL_AGGREGATE_LABEL}
          </p>
          <p className="text-text-subtle mt-1 text-xs">
            {psychosocial.name}
            {period ? ` · ${period}` : ""} · {psychosocial.responseCount} resposta(s)
          </p>
          {psychosocial.factors.length > 0 ? (
            <ul className="mt-1.5 flex flex-wrap gap-2">
              {psychosocial.factors.map((f) => (
                <li
                  key={f.factor}
                  className="rounded-card text-text border border-black/5 bg-white/80 px-2.5 py-1 text-xs"
                >
                  {f.factor} · nível {f.level}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function cancelledPlansNotice(plans: number): string {
  if (plans === 0) return "";
  return plans === 1
    ? " 1 plano de ação foi cancelado."
    : ` ${plans} planos de ação foram cancelados.`;
}

function MeasuresSection({
  risk,
  pgrId,
  readOnly,
  onNotice,
}: {
  risk: ConsolidatedRisk;
  pgrId: string;
  readOnly: boolean;
  onNotice?: (message: string) => void;
}) {
  if (risk.measures.length === 0) {
    return (
      <p className="text-text-subtle mt-1 text-xs">Sem medidas de controle cadastradas</p>
    );
  }
  return (
    <div className="mt-2 flex flex-col gap-2">
      {risk.measures.map((m) => {
        const plan: [string, string | null][] = [
          ["O quê", m.actionWhat],
          ["Como", m.actionHow],
          ["Acompanhamento", m.actionTracking],
          ["Medição", m.actionMeasurement],
          ["Responsável", m.actionResponsible],
          ["Prazo", m.actionDeadline ? formatCivilDate(m.actionDeadline, "br") : null],
        ];
        const plan5w2h = plan.filter(([, v]) => v && v !== "");
        return (
          <div key={m.id} className="rounded-card border border-black/5 bg-white/60 p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-text font-bold">
                {controlLevelLabel(m.controlLevel)}
              </span>
              <MeasureStatusBadge status={m.status} />
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATE_CLASS[m.state]}`}
              >
                {measureStateLabel(m.state)}
              </span>
              {readOnly ? null : (
                <div className="ml-auto">
                  <MeasureActions
                    risk={risk}
                    measure={m}
                    pgrId={pgrId}
                    onDeleted={() => onNotice?.("Medida de controle excluída.")}
                  />
                </div>
              )}
            </div>
            {plan5w2h.length > 0 ? (
              <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                {plan5w2h.map(([label, value]) => (
                  <div key={label} className="flex min-w-0 gap-1.5">
                    <dt className="text-text-subtle font-medium">{label}:</dt>
                    <dd className="text-text min-w-0 font-semibold wrap-anywhere">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function RiskDetailPanel({
  risk,
  pgrId,
  readOnly,
  onNotice,
}: {
  risk: ConsolidatedRisk;
  pgrId: string;
  readOnly: boolean;
  onNotice?: (message: string) => void;
}) {
  const shown = detailItems(risk).filter(([, v]) => v && v !== "");
  const classification = riskClassificationSchema.safeParse(risk.result).data ?? null;
  const reviewText = measureReviewText(classification, risk.assessment?.assessedAt);
  const planState = riskPlanState(risk.planCoverage, risk.result);
  const immediateAction = risk.assessment?.immediateAction ?? null;
  const measurement = measurementLink(risk, pgrId, readOnly);

  return (
    <div className="glass-panel my-2 flex flex-col gap-3 rounded-[14px] border border-black/5 bg-white/40 p-4">
      {readOnly ? null : (
        <RiskActionBar
          risk={risk}
          pgrId={pgrId}
          onDeleted={(plans) =>
            onNotice?.(
              `Risco "${risk.description}" excluído.${cancelledPlansNotice(plans)}`,
            )
          }
        />
      )}

      {risk.pendingAssessment || risk.ergonomicPending ? (
        <p className="text-xs font-semibold text-amber-800">
          Aguardando confirmação:{" "}
          {risk.pendingAssessment ? (
            <Link
              href={withReturnTo(
                `/risks/${risk.id}/assessments`,
                inventoryReturnTo(pgrId, risk.id),
              )}
              className="underline"
            >
              confirmar avaliação do risco
            </Link>
          ) : null}
          {risk.pendingAssessment && risk.ergonomicPending ? " · " : null}
          {risk.ergonomicPending ? (
            <Link
              href={withReturnTo(
                `/risks/${risk.id}/ergonomic-evaluations`,
                inventoryReturnTo(pgrId, risk.id),
              )}
              className="underline"
            >
              confirmar avaliação ergonômica
            </Link>
          ) : null}
        </p>
      ) : null}

      <div className="flex flex-col gap-2 border-b border-black/5 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="text-text-subtle text-xs font-medium">Plano de ação</span>
            <PlanCoverageBadge state={planState} pending={risk.pendingAssessment} />
          </div>
          {readOnly ? null : (
            <p className="text-text-subtle text-xs">
              {risk.pendingAssessment
                ? "Avaliação copiada, aguardando sua confirmação."
                : riskPlanStateGuidance(
                    planState,
                    measureReviewDate(risk.result, risk.assessment?.assessedAt),
                  )}
            </p>
          )}
        </div>
      </div>

      {classification ? (
        <div className="flex flex-col gap-1 border-b border-black/5 pb-3">
          <div className="flex flex-col">
            <span className="text-text-subtle text-xs font-medium">Classificação</span>
            <span className="text-text font-semibold">
              {riskClassificationLabel(classification)}
            </span>
          </div>
          <p className="text-text-subtle text-xs">
            {riskClassificationGuidance(classification)}
          </p>
          {readOnly && reviewText ? (
            <p className="text-text text-xs font-medium">{reviewText}</p>
          ) : null}
          {immediateAction ? (
            <p className="text-text text-xs">
              <span className="font-semibold">
                Providência imediata: {RISK_IMMEDIATE_ACTION_LABELS[immediateAction]}
              </span>
              {risk.assessment?.immediateActionDescription
                ? ` — ${risk.assessment.immediateActionDescription}`
                : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {shown.length > 0 ? (
        <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
          {shown.map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col">
              <dt className="text-text-subtle font-mono text-[10px] font-bold uppercase">
                {label}
              </dt>
              <dd className="text-text font-medium wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {measurement ? (
        <Link
          href={measurement.href}
          className="text-primary self-start text-xs font-bold hover:underline"
        >
          {measurement.label} &rarr;
        </Link>
      ) : null}

      <div className="border-t border-black/5 pt-2">
        <p className="text-text-muted text-xs font-bold">Avaliação ergonômica (NR-17)</p>
        <ErgonomicSection risk={risk} />
      </div>

      <div className="border-t border-black/5 pt-2">
        <p className="text-text-muted text-xs font-bold">Medidas de controle (5W2H)</p>
        <MeasuresSection
          risk={risk}
          pgrId={pgrId}
          readOnly={readOnly}
          onNotice={onNotice}
        />
      </div>

      {risk.epis.length > 0 ? (
        <div className="border-t border-black/5 pt-2">
          <p className="text-text-muted text-xs font-bold">EPIs indicados</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {risk.epis.map((e) => (
              <span
                key={e.id}
                className="rounded-card text-text inline-flex items-center gap-1.5 border border-black/5 bg-white/80 px-2.5 py-1 text-xs font-medium"
              >
                <span>{e.name}</span>
                {e.ca ? <span className="text-text-subtle">· CA {e.ca}</span> : null}
                <span className="text-text-subtle">
                  · {epiNeutralizationLabel(e.neutralization)}
                </span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
