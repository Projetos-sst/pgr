import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/fatigue-program";
import {
  checkinChannelError,
  fatigueCheckinInputSchema,
  fatigueMonthSchema,
  fatigueProgramInputSchema,
  fatigueQuestionnaireDraftSchema,
} from "@/shared/domains/medicine/fatigue-program";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { ValidationError } from "@/shared/errors/validation-error";

/**
 * Programa de fadiga (NOB-142): núcleo comum das Server Actions e da REST. Valida a entrada e
 * delega ao repositório, que confere coordenador, equipe de saúde e escritório (a RLS repete).
 */
const companyUuid = (id: string) => requiredUuid("Empresa inválida.").parse(id);
const versionUuid = (id: string) => requiredUuid("Versão inválida.").parse(id);
const checkinUuid = (id: string) => requiredUuid("Check-in inválido.").parse(id);
const optionalEmployee = (id: string | undefined) =>
  id ? requiredUuid("Trabalhador inválido.").parse(id) : undefined;

export async function getProgram(ctx: TenantContext, companyId: string) {
  return repo.getFatigueProgram(ctx, companyUuid(companyId));
}

export async function saveProgram(ctx: TenantContext, companyId: string, input: unknown) {
  const values = fatigueProgramInputSchema.parse(input);
  return repo.saveFatigueProgram(ctx, companyUuid(companyId), values);
}

export async function listVersions(ctx: TenantContext, companyId: string) {
  return repo.listFatigueVersions(ctx, companyUuid(companyId));
}

export async function getVersion(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
) {
  return repo.getFatigueVersion(ctx, companyUuid(companyId), versionUuid(versionId));
}

export async function createDraft(ctx: TenantContext, companyId: string, input: unknown) {
  const values = fatigueQuestionnaireDraftSchema.parse(input);
  return repo.createFatigueDraft(ctx, companyUuid(companyId), values);
}

export async function replaceDraft(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
  input: unknown,
) {
  const values = fatigueQuestionnaireDraftSchema.parse(input);
  return repo.replaceFatigueDraft(
    ctx,
    companyUuid(companyId),
    versionUuid(versionId),
    values,
  );
}

export async function deleteDraft(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
) {
  return repo.deleteFatigueDraft(ctx, companyUuid(companyId), versionUuid(versionId));
}

export async function publishVersion(
  ctx: TenantContext,
  companyId: string,
  versionId: string,
) {
  return repo.publishFatigueVersion(ctx, companyUuid(companyId), versionUuid(versionId));
}

export async function listCheckins(
  ctx: TenantContext,
  companyId: string,
  filter: { employeeId?: string } = {},
) {
  return repo.listFatigueCheckins(ctx, companyUuid(companyId), {
    employeeId: optionalEmployee(filter.employeeId),
  });
}

export async function getCheckin(
  ctx: TenantContext,
  companyId: string,
  checkinId: string,
) {
  return repo.getFatigueCheckin(ctx, companyUuid(companyId), checkinUuid(checkinId));
}

export async function getCheckinContext(ctx: TenantContext, companyId: string) {
  return repo.getFatigueCheckinContext(ctx, companyUuid(companyId));
}

/**
 * Check-in pela equipe de saúde. O canal `worker_portal` é recusado aqui (e no banco) enquanto o
 * portal do trabalhador não existe (NOB-122/123): não há rota pública nem token.
 */
export async function createCheckin(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  const values = fatigueCheckinInputSchema.parse(input);
  const channelError = checkinChannelError(values.channel);
  if (channelError) throw new ValidationError(channelError, { channel: channelError });
  return repo.insertFatigueCheckin(ctx, companyUuid(companyId), values);
}

/** Agregados de um mês fechado (`AAAA-MM`; padrão: o fechado mais recente). */
export async function getAggregates(
  ctx: TenantContext,
  companyId: string,
  month?: string,
) {
  return repo.getFatigueAggregates(
    ctx,
    companyUuid(companyId),
    month ? fatigueMonthSchema.parse(month) : undefined,
  );
}
