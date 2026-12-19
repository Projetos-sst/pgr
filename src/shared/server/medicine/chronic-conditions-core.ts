import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/chronic-conditions";
import {
  chronicConditionInputSchema,
  periodicityConfirmationSchema,
} from "@/shared/domains/medicine/chronic-conditions";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const examUuid = (id: string) => requiredUuid("Exame inválido.").parse(id);
const conditionUuid = (id: string) => requiredUuid("Condição inválida.").parse(id);

/**
 * Condições crônicas no prontuário segregado (NOB-143), pelo exame: só a conta vinculada ao
 * examinador ou ao coordenador do PCMSO da empresa (repositório e policies da 0103). Owner,
 * colaborador e cliente nunca leem (403 no servidor, zero linhas no banco).
 */
export function listChronicConditions(ctx: TenantContext, examId: string) {
  return repo.listChronicConditions(ctx, examUuid(examId));
}

export function getChronicCondition(
  ctx: TenantContext,
  examId: string,
  conditionId: string,
) {
  return repo.getChronicCondition(ctx, examUuid(examId), conditionUuid(conditionId));
}

export async function createChronicCondition(
  ctx: TenantContext,
  examId: string,
  input: unknown,
) {
  const id = examUuid(examId);
  return repo.createChronicCondition(ctx, id, chronicConditionInputSchema.parse(input));
}

export async function updateChronicCondition(
  ctx: TenantContext,
  examId: string,
  conditionId: string,
  input: unknown,
) {
  const exam = examUuid(examId);
  const condition = conditionUuid(conditionId);
  return repo.updateChronicCondition(
    ctx,
    exam,
    condition,
    chronicConditionInputSchema.parse(input),
  );
}

export async function confirmChronicPeriodicity(
  ctx: TenantContext,
  examId: string,
  conditionId: string,
  input: unknown,
) {
  const exam = examUuid(examId);
  const condition = conditionUuid(conditionId);
  const { followUpPeriodicityMonths } = periodicityConfirmationSchema.parse(input);
  return repo.confirmChronicPeriodicity(ctx, exam, condition, followUpPeriodicityMonths);
}
