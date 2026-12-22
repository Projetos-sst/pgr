import type { RiskClassification } from "./methodology";
import type { RiskPlanCoverage } from "./plan-coverage";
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
};

export type GesRiskLink = { label: string; href: string };

export type GesRiskLinks = {
  detail: string;
  edit: string;
  next: GesRiskLink | null;
};

const NEXT_STEP: Record<RiskPlanCoverage, { label: string; path: string } | null> = {
  not_assessed: { label: "Avaliar", path: "/assessments/new" },
  no_measure: { label: "Cadastrar medida", path: "/control-measures/new" },
  incomplete: { label: "Completar medidas", path: "/control-measures" },
  covered: null,
};

export function gesRiskLinks(
  riskId: string,
  backTo: string,
  coverage: RiskPlanCoverage,
): GesRiskLinks {
  const returnTo = `?returnTo=${encodeURIComponent(backTo)}`;
  const href = (path: string) => `/risks/${riskId}${path}${returnTo}`;
  const step = NEXT_STEP[coverage];
  return {
    detail: href(""),
    edit: href("/edit"),
    next: step ? { label: step.label, href: href(step.path) } : null,
  };
}
