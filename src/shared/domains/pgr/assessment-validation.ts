import type { NewRiskAssessment, RiskAssessment } from "@/shared/db/schema/risks";

export const PENDING_VALIDATION_LABEL = "Pendente de validação";

export function buildCopiedAssessment(
  source: RiskAssessment,
  target: { orgId: string; riskId: string },
): NewRiskAssessment {
  return {
    orgId: target.orgId,
    riskId: target.riskId,
    criterion: source.criterion,
    severity: source.severity,
    probability: source.probability,
    riskLevel: source.riskLevel,
    uncertaintyDegree: source.uncertaintyDegree,
    pendingValidation: true,
  };
}
