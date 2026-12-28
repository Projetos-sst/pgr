import { z } from "zod";

import type { RiskControlContext } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import type { RiskAssessmentFillContext } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type { GesRiskContext } from "@/shared/domains/pgr/ai-risk-suggestion";

export const AGENT_KEYS = [
  "risk-suggestion",
  "risk-assessment",
  "control-measure",
] as const;
export const SCENARIO_KEYS = ["vibracao", "ruido", "ergonomico", "psicossocial"] as const;
export const FAILURE_KINDS = [
  "limite",
  "timeout",
  "tokens",
  "formato",
  "vazio",
  "provedor",
] as const;

export type AgentKey = (typeof AGENT_KEYS)[number];
export type ScenarioKey = (typeof SCENARIO_KEYS)[number];
export type FailureKind = (typeof FAILURE_KINDS)[number];

export type BenchCase =
  | { id: string; agent: "risk-suggestion"; scenario: ScenarioKey; input: GesRiskContext }
  | {
      id: string;
      agent: "risk-assessment";
      scenario: ScenarioKey;
      input: RiskAssessmentFillContext;
    }
  | {
      id: string;
      agent: "control-measure";
      scenario: ScenarioKey;
      input: RiskControlContext;
    };

export const resultRowSchema = z.object({
  rodada: z.number().int(),
  hora: z.string(),
  modelo: z.string(),
  provedor: z.string(),
  agente: z.enum(AGENT_KEYS),
  cenario: z.enum(SCENARIO_KEYS),
  duracaoMs: z.number(),
  sucesso: z.boolean(),
  tipoFalha: z.enum(FAILURE_KINDS).nullable(),
  statusHttp: z.number().int().nullable(),
  itensBrutos: z.number().int().nullable(),
  itensValidos: z.number().int().nullable(),
  fimResposta: z.string().nullable().default(null),
  tokensSaida: z.number().int().nullable().default(null),
  tokensRaciocinio: z.number().int().nullable().default(null),
  saida: z.unknown(),
});

export type ResultRow = z.infer<typeof resultRowSchema>;

export type HttpRecord = {
  status: number | null;
  errorInBody: boolean;
  aborted: boolean;
};

export type Completion = {
  finishReason: string | null;
  completionTokens: number | null;
  reasoningTokens: number | null;
};

export type StopReason = { status: number; message: string };

export type Observation = {
  runFailed: boolean;
  durationMs: number;
  timeoutMs: number;
  http: HttpRecord[];
  parseCalled: boolean;
  validItems: number | null;
  finishReason?: string | null;
};
