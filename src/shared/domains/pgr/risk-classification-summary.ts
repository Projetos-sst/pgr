import {
  RISK_CLASSIFICATION_ORDER,
  riskClassificationLabel,
  riskClassificationSchema,
  type RiskClassification,
} from "./methodology";

/**
 * Contagem dos riscos por classe da metodologia do projeto (Trivial, Tolerável, Moderado,
 * Substancial, Intolerável) — a mesma classe gravada na avaliação vigente (`result`, derivado
 * das faixas da organização em `deriveAssessmentResult`) e mostrada na tela do risco.
 *
 * Nada aqui reclassifica pelo nível (`prob × sev`): as faixas são configuráveis por
 * organização, então limites fixos (ex.: "nível ≥ 10 é alto") divergiriam da tela do risco e do
 * documento. Sem classe reconhecida (sem avaliação vigente, avaliação pendente de validação ou
 * valor desconhecido) o risco entra em "sem classificação", nunca numa classe inventada.
 */
export type RiskClassificationCounts = Record<RiskClassification, number> & {
  unclassified: number;
  total: number;
};

export function countRisksByClassification(
  results: Iterable<string | null | undefined>,
): RiskClassificationCounts {
  const counts: RiskClassificationCounts = {
    trivial: 0,
    tolerable: 0,
    moderate: 0,
    substantial: 0,
    intolerable: 0,
    unclassified: 0,
    total: 0,
  };
  for (const result of results) {
    counts.total += 1;
    const classification = riskClassificationSchema.safeParse(result).data;
    if (classification) counts[classification] += 1;
    else counts.unclassified += 1;
  }
  return counts;
}

/** Classe reconhecida de um `result` cru (texto no banco), ou `null`. */
export function parseRiskClassification(
  result: string | null | undefined,
): RiskClassification | null {
  return riskClassificationSchema.safeParse(result).data ?? null;
}

/** Classes da mais grave para a menos grave — a ordem dos cartões do painel. */
export const RISK_CLASSIFICATION_BY_SEVERITY: readonly RiskClassification[] = [
  ...RISK_CLASSIFICATION_ORDER,
].reverse();

/** Rótulo do cartão do painel: "Risco moderado", com o rótulo oficial da classe. */
export function riskClassificationCardLabel(classification: RiskClassification): string {
  return `Risco ${riskClassificationLabel(classification).toLocaleLowerCase("pt-BR")}`;
}
