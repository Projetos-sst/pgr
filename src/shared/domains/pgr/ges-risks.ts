import type { RiskClassification } from "./methodology";
import { riskPlanState, type RiskPlanCoverage } from "./plan-coverage";
import type { RiskAgentType } from "./risks";

export type GesRiskItem = {
  id: string;
  agentType: RiskAgentType;
  hazard: string | null;
  description: string;
  riskLevel: number | null;
  result: RiskClassification | null;
  assessedAt?: string | null;
  coverage: RiskPlanCoverage;
  pendingAssessment?: true;
};

export type GesRiskLink = { label: string; href: string };

export type GesRiskLinks = {
  detail: string;
  edit: string;
  next: GesRiskLink | null;
};

const PENDING_STEP = { label: "Confirmar avaliação", path: "/assessments" };

const NEXT_STEP: Record<RiskPlanCoverage, { label: string; path: string } | null> = {
  not_assessed: { label: "Avaliar", path: "/assessments/new" },
  no_measure: { label: "Cadastrar medida", path: "/control-measures/new" },
  incomplete: { label: "Completar medidas", path: "/control-measures" },
  covered: null,
};

const OPTIONAL_MEASURE_STEP = {
  label: "Cadastrar medida (opcional)",
  path: "/control-measures/new",
};

function nextStep(
  coverage: RiskPlanCoverage,
  pendingAssessment: boolean,
  result: RiskClassification | null,
): { label: string; path: string } | null {
  if (pendingAssessment && coverage === "not_assessed") return PENDING_STEP;
  const state = riskPlanState(coverage, result);
  if (state === "monitoring_only" || state === "no_action_required")
    return OPTIONAL_MEASURE_STEP;
  return NEXT_STEP[coverage];
}

export function gesRiskLinks(
  riskId: string,
  backTo: string,
  coverage: RiskPlanCoverage,
  pendingAssessment = false,
  result: RiskClassification | null = null,
): GesRiskLinks {
  const returnTo = `?returnTo=${encodeURIComponent(backTo)}`;
  const href = (path: string) => `/risks/${riskId}${path}${returnTo}`;
  const step = nextStep(coverage, pendingAssessment, result);
  return {
    detail: href(""),
    edit: href("/edit"),
    next: step ? { label: step.label, href: href(step.path) } : null,
  };
}
