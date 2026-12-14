import { z } from "zod";

/**
 * Origem polimórfica de um Plano de Ação (Fase 06 / US6). `origin_type` é **TEXT validado na
 * aplicação** (não pgEnum) — aceita `risk`, `incident`, `control_measure` (issue #51) e
 * `medical_communication` (NOB-110, F6b);
 * `inspection`/`non_conformity` plugam depois sem migration. `origin_id` **não** tem FK física:
 * existência/tenant são validados na aplicação (origem inválida/inexistente/cross-tenant →
 * `FK_NOT_FOUND`/422).
 */

export const ACTION_PLAN_ORIGIN_TYPES = [
  "risk",
  "incident",
  "control_measure",
  // NOB-110 (F6b, lacuna 9, D9.5): comunicação da Medicina ao PGR (NR-7 7.5.5, 7.5.19.4,
  // 7.5.19.5 d). O snapshot mostra só o assunto e o grupo; nunca vai à IA.
  "medical_communication",
] as const;

export const actionPlanOriginTypeSchema = z.enum(ACTION_PLAN_ORIGIN_TYPES);
export type ActionPlanOriginType = z.infer<typeof actionPlanOriginTypeSchema>;

/**
 * Origens aceitas pela auditoria de riscos e pela sugestão por IA. A comunicação da Medicina fica
 * de fora: o texto é do médico e nada da área médica vai à IA (F6b, regra 8 do desenho 08).
 */
export const RISK_AUDIT_ORIGIN_TYPES = ["risk", "incident", "control_measure"] as const;
export const riskAuditOriginTypeSchema = z.enum(RISK_AUDIT_ORIGIN_TYPES);

export const ORIGIN_TYPE_LABELS: Record<ActionPlanOriginType, string> = {
  risk: "Risco",
  incident: "Incidente",
  control_measure: "Medida de Controle",
  medical_communication: "Comunicação da Medicina",
};

export function originTypeLabel(value: string): string {
  return ORIGIN_TYPE_LABELS[value as ActionPlanOriginType] ?? value;
}

/**
 * Representação **segura** da origem para exibição (get/list). Não expõe PII nem dado médico do
 * incidente. `removed = true` quando a origem foi apagada depois (o plano permanece como histórico
 * — FR-036). `title` é uma descrição resumida permitida (nunca conteúdo sensível).
 */
export type OriginSnapshot = {
  type: ActionPlanOriginType;
  id: string;
  title: string | null;
  company: string | null; // empresa derivada (risco→GES→empresa / incidente→empresa)
  /** Empresa da origem quando a rota depende dela (comunicação da Medicina, NOB-110 F6b). */
  companyId?: string | null;
  removed: boolean;
};

/** Rota da origem do plano de ação; `null` quando a origem foi removida ou não tem rota. */
export function actionPlanOriginHref(
  origin: Pick<OriginSnapshot, "type" | "id" | "removed" | "companyId">,
): string | null {
  if (origin.removed) return null;
  switch (origin.type) {
    case "risk":
      return `/risks/${origin.id}`;
    case "medical_communication":
      return origin.companyId
        ? `/companies/${origin.companyId}/pgr-communications/${origin.id}`
        : null;
    default:
      return `/incidents/${origin.id}`;
  }
}
