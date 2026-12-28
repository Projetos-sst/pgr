import "server-only";

import {
  withoutItemNumber,
  type GesRiskContext,
  type ModelRiskItem,
  type RiskFillFocus,
  type SuggestedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import type {
  ControlMeasureFillFocus,
  RiskControlContext,
  SuggestedControlMeasure,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";
import type {
  EpiRiskFillContext,
  SuggestedEpiLink,
} from "@/shared/domains/pgr/ai-epi-risk-fill";
import type {
  FilledRiskAssessment,
  RiskAssessmentFillContext,
} from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type {
  JobRoleTrainingContext,
  SuggestedTraining,
} from "@/shared/domains/pgr/ai-training-suggestion";
import type { SuggestionInput } from "@/shared/domains/safety/action-plan-suggestion";
import type {
  ServiceOrderInstructionContext,
  SuggestedInstruction,
} from "@/shared/domains/safety/ai-service-order-instructions";
import type { WorkPermitPrecautionsContext } from "@/shared/domains/work-permits/ai-precautions-fill";
import type {
  FilledPgrTexts,
  PgrTextsFillContext,
} from "@/shared/domains/pgr/ai-pgr-texts-fill";
import type {
  ErgonomicEvaluationFillContext,
  FilledErgonomicEvaluation,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";

import { actionPlanAgent } from "./action-plan/agent";
import { controlMeasureAgent } from "./control-measure/agent";
import { epiRiskAgent } from "./epi-risk/agent";
import { ergonomicEvaluationAgent } from "./ergonomic-evaluation/agent";
import { pgrTextsAgent } from "./pgr-texts/agent";
import { mastraAiService } from "./core/mastra-ai-service";
import { requiredTrainingAgent } from "./required-training/agent";
import { riskAssessmentAgent } from "./risk-assessment/agent";
import { riskSuggestionAgent } from "./risk-suggestion/agent";
import type { RiskSuggestionPromptOptions } from "./risk-suggestion/prompt";
import { serviceOrderInstructionAgent } from "./service-order-instructions/agent";
import { workPermitPrecautionsAgent } from "./work-permit-precautions/agent";

/**
 * Ponto de entrada da camada de agentes: é aqui que a **definição** de cada agente
 * (declarativa e pura) encontra o **executor** (`MastraAiService`). Os cores importam
 * daqui e não conhecem nem o Mastra nem o provedor — trocar de framework mexe neste
 * arquivo e no serviço, em mais nada.
 *
 * Agente novo = definir a classe em `<nome>/agent.ts` e exportar a fachada aqui.
 */

export { mastraAiService, MastraAiService } from "./core/mastra-ai-service";
export { SstAgent } from "./core/sst-agent";
export {
  riskSuggestionAgent,
  actionPlanAgent,
  controlMeasureAgent,
  epiRiskAgent,
  ergonomicEvaluationAgent,
  pgrTextsAgent,
  riskAssessmentAgent,
  requiredTrainingAgent,
  serviceOrderInstructionAgent,
  workPermitPrecautionsAgent,
};

/** Riscos ocupacionais candidatos para um GES, a partir do contexto não-PII. */
export async function requestRiskSuggestions(
  ctx: GesRiskContext,
  options: RiskSuggestionPromptOptions = {},
): Promise<ModelRiskItem[]> {
  return mastraAiService.run(riskSuggestionAgent, { ...ctx, ...options });
}

export async function requestRiskFill(
  ctx: GesRiskContext,
  focus: RiskFillFocus,
): Promise<SuggestedRisk[]> {
  const items = await mastraAiService.run(riskSuggestionAgent, { ...ctx, focus });
  return withoutItemNumber(items);
}

/** Plano 5W2H para um risco já sanitizado (incidente nunca vai à IA). Validado no core. */
export async function requestActionPlanSuggestion(
  input: SuggestionInput,
): Promise<unknown> {
  return mastraAiService.run(actionPlanAgent, input);
}

/** Medidas de controle candidatas para um risco, na hierarquia da NR-01. */
export async function requestControlMeasureSuggestions(
  ctx: RiskControlContext,
): Promise<SuggestedControlMeasure[]> {
  return mastraAiService.run(controlMeasureAgent, ctx);
}

export async function requestControlMeasureFill(
  ctx: RiskControlContext,
  focus: ControlMeasureFillFocus,
): Promise<SuggestedControlMeasure[]> {
  return mastraAiService.run(controlMeasureAgent, { ...ctx, focus });
}

export async function requestEpiRiskFill(
  ctx: EpiRiskFillContext,
): Promise<SuggestedEpiLink[]> {
  return mastraAiService.run(epiRiskAgent, ctx);
}

export async function requestRiskAssessmentFill(
  ctx: RiskAssessmentFillContext,
): Promise<FilledRiskAssessment | null> {
  return mastraAiService.run(riskAssessmentAgent, ctx);
}

export async function requestErgonomicEvaluationFill(
  ctx: ErgonomicEvaluationFillContext,
): Promise<FilledErgonomicEvaluation | null> {
  return mastraAiService.run(ergonomicEvaluationAgent, ctx);
}

export async function requestPgrTextsFill(
  ctx: PgrTextsFillContext,
): Promise<FilledPgrTexts | null> {
  return mastraAiService.run(pgrTextsAgent, ctx);
}

export async function requestWorkPermitPrecautionsFill(
  ctx: WorkPermitPrecautionsContext,
): Promise<string[]> {
  return mastraAiService.run(workPermitPrecautionsAgent, ctx);
}

/** Treinamentos exigidos por norma para uma função, ancorados nas NRs do MTE. */
export async function requestRequiredTrainingSuggestions(
  ctx: JobRoleTrainingContext,
): Promise<SuggestedTraining[]> {
  return mastraAiService.run(requiredTrainingAgent, ctx);
}

/** Instruções de segurança de uma OS, na voz imperativa (NR-01 1.4.1). */
export async function requestServiceOrderInstructions(
  ctx: ServiceOrderInstructionContext,
): Promise<SuggestedInstruction[]> {
  return mastraAiService.run(serviceOrderInstructionAgent, ctx);
}
