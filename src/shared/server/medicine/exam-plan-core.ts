import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/medical-exam-plans";
import { isActorCompanyCoordinator } from "@/shared/db/repositories/medico-user-links";
import {
  addItemSchema,
  approvePlanSchema,
  basedOnFromProposal,
  draftItemsFromProposal,
  itemDecisionSchema,
  planBasisStatus,
  proposalUsableRiskIds,
} from "@/shared/domains/medicine/exam-plan";
import { PROCEDURE_CATALOG_SOURCE } from "@/shared/domains/medicine/procedure-catalog";
import type { ExamProposal } from "@/shared/domains/medicine/exam-proposal";
import {
  CRITICAL_ACTIVITY_HINT_PATTERN,
  criticalActivityInputSchema,
  criticalActivityWithdrawalSchema,
} from "@/shared/domains/medicine/specific-aptitudes";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { getExamProposal } from "./exam-proposal-core";

const companyUuid = (id: string) => requiredUuid("Empresa inválida.").parse(id);
const planUuid = (id: string) => requiredUuid("Plano inválido.").parse(id);

export function listPlans(ctx: TenantContext, companyId: string) {
  return repo.listExamPlans(ctx, companyUuid(companyId));
}

/**
 * Indício NÃO bloqueante (NOB-110): grupos/funções com risco do PGR cujo texto menciona altura ou
 * espaço confinado. Só sugere "verifique se há atividade crítica"; nunca cria nem exige nada.
 */
function criticalActivityHints(proposal: ExamProposal) {
  const out = new Map<
    string,
    { exposureGroup: string; jobRole: string | null; risks: string[] }
  >();
  for (const group of proposal.groups) {
    const risks = [
      ...group.suggestions.flatMap((s) => s.triggeredBy),
      ...group.withoutRule,
    ]
      .map((r) => r.description)
      .filter((d) => CRITICAL_ACTIVITY_HINT_PATTERN.test(d));
    if (!risks.length) continue;
    const key = `${group.exposureGroup}\u0000${group.jobRole ?? ""}`;
    const entry = out.get(key) ?? {
      exposureGroup: group.exposureGroup,
      jobRole: group.jobRole,
      risks: [],
    };
    entry.risks = [...new Set([...entry.risks, ...risks])];
    out.set(key, entry);
  }
  return [...out.values()];
}

/**
 * Detalhe do plano + se a conta da sessão pode decidir (coordenadora vinculada) + a situação da
 * proveniência frente aos riscos validados de hoje (`basis`: `current`, `outdated` ou `legacy`;
 * só leitura — a aprovação confere de novo, na transação e sob a trava da base de riscos).
 */
export async function getPlan(ctx: TenantContext, planId: string) {
  const plan = await repo.getExamPlan(ctx, planUuid(planId));
  const [canDecide, proposal] = await Promise.all([
    isActorCompanyCoordinator(ctx, plan.companyId),
    getExamProposal(ctx, plan.companyId),
  ]);
  const basis = planBasisStatus(plan.basedOn, {
    sources: proposal.basis,
    riskIds: proposalUsableRiskIds(proposal),
  });
  return {
    ...plan,
    canDecide,
    basis,
    criticalActivityHints: criticalActivityHints(proposal),
  };
}

/** Rascunho a partir da proposta atual (riscos validados de fonte vigente, NOB-147). */
export async function createDraft(ctx: TenantContext, companyId: string) {
  const id = companyUuid(companyId);
  const proposal = await getExamProposal(ctx, id);
  return repo.createExamPlanDraft(ctx, id, {
    items: draftItemsFromProposal(proposal),
    basedOn: basedOnFromProposal(proposal),
    rulesVersion: proposal.rulesVersion,
    catalogVersion: PROCEDURE_CATALOG_SOURCE.version,
  });
}

export function decideItem(
  ctx: TenantContext,
  planId: string,
  itemId: string,
  input: unknown,
) {
  return repo.decideExamPlanItem(
    ctx,
    planUuid(planId),
    requiredUuid("Item inválido.").parse(itemId),
    itemDecisionSchema.parse(input),
  );
}

export function addItem(ctx: TenantContext, planId: string, input: unknown) {
  return repo.addExamPlanItem(ctx, planUuid(planId), addItemSchema.parse(input));
}

export function approve(ctx: TenantContext, planId: string, input: unknown) {
  return repo.approveExamPlan(
    ctx,
    planUuid(planId),
    approvePlanSchema.parse(input ?? {}),
  );
}

/** Atividade crítica do plano (NR-7 7.5.3): só a coordenadora, só em rascunho. */
export function addCriticalActivity(ctx: TenantContext, planId: string, input: unknown) {
  return repo.addExamPlanCriticalActivity(
    ctx,
    planUuid(planId),
    criticalActivityInputSchema.parse(input),
  );
}

export function removeCriticalActivity(
  ctx: TenantContext,
  planId: string,
  activityId: string,
) {
  return repo.removeExamPlanCriticalActivity(
    ctx,
    planUuid(planId),
    requiredUuid("Atividade crítica inválida.").parse(activityId),
  );
}

export async function listCriticalActivities(ctx: TenantContext, planId: string) {
  return (await repo.getExamPlan(ctx, planUuid(planId))).criticalActivities;
}

/** Copia para o rascunho as atividades críticas da versão aprovada em vigor (NOB-110). */
export function copyPreviousCriticalActivities(ctx: TenantContext, planId: string) {
  return repo.copyPreviousCriticalActivities(ctx, planUuid(planId));
}

/** Retirada, com motivo, de atividade crítica da versão anterior que não segue (NOB-110). */
export function withdrawPreviousCriticalActivity(
  ctx: TenantContext,
  planId: string,
  input: unknown,
) {
  return repo.withdrawPreviousCriticalActivity(
    ctx,
    planUuid(planId),
    criticalActivityWithdrawalSchema.parse(input),
  );
}
