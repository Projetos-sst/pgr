import Link from "next/link";

import {
  controlLevelLabel,
  isNr09EligibleAgent,
  riskPlanState,
  type ConsolidatedMeasure,
  type ConsolidatedRisk,
} from "@/shared/domains/pgr/pgr-consolidated";
import { controlMeasureSummary } from "@/shared/domains/pgr/control-measure";

import { DeleteRisk } from "../../../risks/_components/delete-risk";
import { DeleteControlMeasure } from "../../../risks/[id]/control-measures/_components/delete-control-measure";
import { withReturnTo } from "../../../_ui/return-to";
import { EditRowAction, RowActions } from "../../../_ui/row-actions";

const ACTION_LINK_CLASS =
  "glass-panel text-text-muted rounded-card hover:text-text px-3 py-1.5 text-xs font-bold transition-colors";

const FIX_LINK_CLASS =
  "btn-primary rounded-card px-3 py-1.5 text-xs font-bold transition-colors";

export function inventoryReturnTo(pgrId: string, riskId?: string): string {
  const base = `/pgr/${pgrId}?tab=consolidated`;
  return riskId ? `${base}&risk=${riskId}` : base;
}

export function measurementLink(
  risk: ConsolidatedRisk,
  pgrId: string,
  readOnly: boolean,
): { href: string; label: string } | null {
  if (readOnly || !isNr09EligibleAgent(risk.agentType)) return null;
  return {
    href: withReturnTo(
      `/risks/${risk.id}/assessments/new?criterion=quantitative`,
      inventoryReturnTo(pgrId, risk.id),
    ),
    label: risk.assessment?.measuredValue ? "Lançar nova medição" : "Lançar medição",
  };
}

export function coverageFixLink(
  risk: ConsolidatedRisk,
  pgrId: string,
): { href: string; label: string; required: boolean } | null {
  const returnTo = inventoryReturnTo(pgrId, risk.id);
  const newMeasureHref = withReturnTo(`/risks/${risk.id}/control-measures/new`, returnTo);
  if (risk.pendingAssessment && risk.planCoverage === "not_assessed") {
    return {
      href: withReturnTo(`/risks/${risk.id}/assessments`, returnTo),
      label: "Confirmar avaliação",
      required: true,
    };
  }
  switch (riskPlanState(risk.planCoverage, risk.result)) {
    case "not_assessed":
      return {
        href: withReturnTo(`/risks/${risk.id}/assessments/new`, returnTo),
        label: "Avaliar risco",
        required: true,
      };
    case "no_measure":
      return { href: newMeasureHref, label: "Cadastrar medida", required: true };
    case "monitoring_only":
    case "no_action_required":
      return {
        href: newMeasureHref,
        label: "Cadastrar medida (opcional)",
        required: false,
      };
    case "incomplete":
      return {
        href: withReturnTo(`/risks/${risk.id}/control-measures`, returnTo),
        label: "Revisar medidas",
        required: true,
      };
    case "covered":
      return null;
  }
}

export function RiskActionBar({
  risk,
  pgrId,
  onDeleted,
}: {
  risk: ConsolidatedRisk;
  pgrId: string;
  onDeleted?: (cancelledPlans: number) => void;
}) {
  const returnTo = inventoryReturnTo(pgrId, risk.id);
  const fix = coverageFixLink(risk, pgrId);
  return (
    <div
      role="group"
      aria-label="Ações do risco"
      className="flex flex-wrap items-center gap-2 border-b border-black/5 pb-3"
    >
      {fix?.required ? (
        <Link href={fix.href} className={FIX_LINK_CLASS}>
          {fix.label}
        </Link>
      ) : null}
      <Link
        href={withReturnTo(`/risks/${risk.id}/edit`, returnTo)}
        className={ACTION_LINK_CLASS}
      >
        Editar risco
      </Link>
      <Link
        href={withReturnTo(`/risks/${risk.id}/assessments`, returnTo)}
        className={ACTION_LINK_CLASS}
      >
        Avaliações
      </Link>
      <Link
        href={withReturnTo(`/risks/${risk.id}/control-measures`, returnTo)}
        className={ACTION_LINK_CLASS}
      >
        Medidas de controle
      </Link>
      {fix && !fix.required ? (
        <Link href={fix.href} className={ACTION_LINK_CLASS}>
          {fix.label}
        </Link>
      ) : null}
      <div className="ml-auto">
        <DeleteRisk
          id={risk.id}
          pgrId={pgrId}
          entityName={`risco "${risk.description}"`}
          buttonLabel="Excluir risco"
          hasLabel
          compact
          onDeleted={onDeleted}
        />
      </div>
    </div>
  );
}

export function MeasureActions({
  risk,
  measure,
  pgrId,
  onDeleted,
}: {
  risk: ConsolidatedRisk;
  measure: ConsolidatedMeasure;
  pgrId: string;
  onDeleted?: () => void;
}) {
  const summary = `${controlLevelLabel(measure.controlLevel)}: ${controlMeasureSummary(measure)}`;
  return (
    <RowActions>
      <EditRowAction
        href={withReturnTo(
          `/risks/${risk.id}/control-measures/${measure.id}/edit`,
          inventoryReturnTo(pgrId, risk.id),
        )}
        label={`Editar medida de controle ${summary}`}
      />
      <DeleteControlMeasure
        riskId={risk.id}
        id={measure.id}
        entityName={`medida de controle ${summary}`}
        summary={summary}
        onDeleted={onDeleted}
      />
    </RowActions>
  );
}
