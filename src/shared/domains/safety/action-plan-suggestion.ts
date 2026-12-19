import { z } from "zod";

import { actionPlanOriginTypeSchema } from "./action-plan-origin";

/**
 * Domínio **puro** da sugestão de plano 5W2H por IA (Fase 06 / US7). Sem acesso a banco nem
 * ao provedor — só as origens aceitas (só risco), a **allowlist não-PII** de entrada (P0 de
 * privacidade) e a validação da saída 5W2H. A regra de sanitização vive aqui uma única vez: o input enviado ao provedor é
 * **construído campo a campo** a partir de uma allowlist, nunca copiado do registro cru (que
 * pode conter nome/CPF/hospital/lesão/testemunhas). Testado por ausência dessas chaves.
 */

/** `kind` gravado em `ai_usage_events` (coluna TEXT → zero migration). */
export const ACTION_PLAN_SUGGESTION_KIND = "action_plan_suggestion";

const MAX_5W2H = 2000;
const clamp = (v: unknown) =>
  typeof v === "string" ? v.trim().slice(0, 800) : undefined;

// ── Input sanitizado (allowlist não-PII, research §7) ────────────────────────────

/**
 * Contexto técnico de um **risco** permitido no prompt: tipo/descrição do risco e ambiente
 * do GES (processo + características físicas + **títulos** de função). Nunca `employees`/PII.
 */
export const riskSuggestionContextSchema = z
  .object({
    kind: z.literal("risk"),
    agentType: z.string().min(1),
    description: z.string().min(1),
    hazard: z.string().optional(),
    sources: z.string().optional(),
    possibleInjuries: z.string().optional(),
    gesName: z.string().optional(),
    processDescription: z.string().optional(),
    environment: z.string().optional(),
    roleTitles: z.array(z.string()).optional(),
  })
  .strict();

/** Só o risco chega ao provedor: incidente/acidente nunca (ver `aiSuggestionBlockedReason`). */
export const suggestionInputSchema = riskSuggestionContextSchema;
export type SuggestionInput = z.infer<typeof suggestionInputSchema>;

/** Chaves da allowlist por origem — a única superfície que pode chegar ao provedor. */
export const RISK_SUGGESTION_ALLOWED_KEYS = [
  "kind",
  "agentType",
  "description",
  "hazard",
  "sources",
  "possibleInjuries",
  "gesName",
  "processDescription",
  "environment",
  "roleTitles",
] as const;

// ── Origens com sugestão por IA (revisão F12R, P2) ─────────────────────────────

/**
 * Só o **risco** vai à IA. Incidente/acidente é dado de saúde P0, "nunca em log/IA/fixture"
 * (Fase 06, fatia 023): mesmo tipo + categoria (`occupational_disease`, `fatal`, `with_leave`)
 * + data exata reidentificam o caso, então a origem incidente é bloqueada por inteiro, antes da
 * cota e do provedor. A comunicação da Medicina também nunca vai (texto do médico, F6b) e a
 * medida de controle não tem contexto de sugestão. Reabilitar o incidente com campos mínimos
 * é decisão do Carlos (registrada no api-design).
 */
export const AI_SUGGESTION_ORIGIN_TYPES = ["risk"] as const;

export const INCIDENT_AI_SUGGESTION_BLOCKED_MESSAGE =
  "A sugestão por IA não está disponível para planos de ação originados de incidentes.";

const BLOCKED_ORIGIN_MESSAGES: Record<string, string> = {
  incident: INCIDENT_AI_SUGGESTION_BLOCKED_MESSAGE,
  control_measure:
    "A sugestão por IA não está disponível para planos de ação originados de medidas de controle.",
  medical_communication:
    "A sugestão por IA não está disponível para planos de ação originados de comunicações da Medicina.",
};

/** `null` quando a origem aceita sugestão por IA; senão, o motivo exibido ao usuário. */
export function aiSuggestionBlockedReason(originType: string): string | null {
  if ((AI_SUGGESTION_ORIGIN_TYPES as readonly string[]).includes(originType)) return null;
  return (
    BLOCKED_ORIGIN_MESSAGES[originType] ??
    "A sugestão por IA não está disponível para esta origem de plano de ação."
  );
}

/**
 * Constrói o input do **risco** campo a campo (allowlist). Recebe um objeto cru arbitrário
 * (mesmo com PII) e devolve **apenas** os campos permitidos, validados por `.strict()`.
 */
export function sanitizeRiskSuggestionContext(
  raw: Record<string, unknown>,
): SuggestionInput {
  const roleTitles = Array.isArray(raw.roleTitles)
    ? (raw.roleTitles as unknown[])
        .map((t) => (typeof t === "string" ? t.trim() : ""))
        .filter((t) => t.length > 0)
    : undefined;
  return riskSuggestionContextSchema.parse({
    kind: "risk",
    agentType: clamp(raw.agentType) ?? "",
    description: clamp(raw.description) ?? "",
    hazard: clamp(raw.hazard),
    sources: clamp(raw.sources),
    possibleInjuries: clamp(raw.possibleInjuries),
    gesName: clamp(raw.gesName),
    processDescription: clamp(raw.processDescription),
    environment: clamp(raw.environment),
    roleTitles: roleTitles && roleTitles.length > 0 ? roleTitles : undefined,
  });
}

// ── Output 5W2H (validado item-a-item) ────────────────────────────────────────

const w = (label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} é obrigatório`)
    .max(MAX_5W2H, `${label} deve ter no máximo ${MAX_5W2H} caracteres`);

/**
 * Saída 5W2H da IA — **só** os campos que preenchem o formulário de criação de plano.
 * `org_id`/`origin_*`/`status`/timestamps **nunca** vêm da IA (server-only). Resposta
 * inválida do provedor → tratada como indisponibilidade (`AI_UNAVAILABLE`) pelo core.
 */
export const actionPlanSuggestionSchema = z
  .object({
    what: w("O quê"),
    why: w("Por quê"),
    who: w("Quem"),
    where: w("Onde"),
    when: z.iso.date().nullish(),
    how: w("Como"),
    howMuch: z.coerce.number().min(0).nullish(),
    priority: z.coerce.number().int().min(1).max(3).nullish(),
  })
  .strict();
export type ActionPlanSuggestion = z.infer<typeof actionPlanSuggestionSchema>;

/**
 * Valida a saída crua do provedor. Aceita `unknown`/`{ plan: {...} }`; normaliza `null` →
 * `undefined` nos opcionais. Falha de parse não lança aqui — o core decide degradar.
 */
export function parseActionPlanSuggestion(raw: unknown): ActionPlanSuggestion | null {
  const candidate =
    raw && typeof raw === "object" && "plan" in raw
      ? (raw as { plan: unknown }).plan
      : raw;
  const parsed = actionPlanSuggestionSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export { actionPlanOriginTypeSchema };
