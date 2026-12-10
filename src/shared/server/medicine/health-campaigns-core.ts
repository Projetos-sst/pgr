import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/health-campaigns";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  HEALTH_CAMPAIGN_CATALOG,
  HEALTH_CAMPAIGN_CATALOG_REFERENCE_DATE,
  HEALTH_CAMPAIGN_CATALOG_VERSION,
} from "@/shared/domains/medicine/health-campaign-catalog";
import {
  healthCampaignExecutionSchema,
  healthCampaignInputSchema,
  healthCampaignListFilterSchema,
  healthCampaignSuggestionSchema,
  suggestionRows,
  type HealthCampaignValues,
} from "@/shared/domains/medicine/health-campaigns";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { ValidationError } from "@/shared/errors/validation-error";
import type { PageParams } from "@/shared/pagination";

/**
 * Núcleo das campanhas de saúde (NOB-108), usado pelas Server Actions e pelo REST: valida a
 * entrada (zod), confere ids e datas no servidor e delega ao repositório (tenant, Medicina e
 * autoria vêm da sessão).
 */
const companyUuid = (id: string) => requiredUuid("Empresa inválida.").parse(id);
const campaignUuid = (id: string) => requiredUuid("Campanha inválida.").parse(id);

const FUTURE_PERFORMED_MESSAGE = "A data da realização não pode ser futura.";

function assertNotFuture(performedOn: string | null | undefined) {
  if (performedOn && performedOn > todayInSaoPaulo())
    throw new ValidationError(FUTURE_PERFORMED_MESSAGE, {
      performedOn: FUTURE_PERFORMED_MESSAGE,
    });
}

function toWrite(values: HealthCampaignValues): repo.HealthCampaignWrite {
  assertNotFuture(values.performedOn);
  return {
    catalogCode: values.catalogCode ?? null,
    theme: values.theme,
    periodStart: values.periodStart,
    periodEnd: values.periodEnd,
    targetAudience: values.targetAudience,
    responsibleName: values.responsibleName,
    responsibleUserId: values.responsibleUserId ?? null,
    status: values.status,
    objective: values.objective ?? null,
    goal: values.goal ?? null,
    indicator: values.indicator ?? null,
    notes: values.notes ?? null,
    performedOn: values.performedOn ?? null,
    executionRecord: values.executionRecord ?? null,
    participantsCount: values.participantsCount ?? null,
    evidencePath: values.evidencePath ?? null,
  };
}

/** Catálogo de sugestões (código, sem banco): versão, data de referência e entradas. */
export function healthCampaignCatalog() {
  return {
    version: HEALTH_CAMPAIGN_CATALOG_VERSION,
    referenceDate: HEALTH_CAMPAIGN_CATALOG_REFERENCE_DATE,
    mandatory: false as const,
    entries: HEALTH_CAMPAIGN_CATALOG,
  };
}

export function listHealthCampaigns(
  ctx: TenantContext,
  companyId: string,
  params: PageParams & { year?: unknown; status?: unknown } = {},
) {
  const filter = healthCampaignListFilterSchema.parse({
    year: params.year,
    status: params.status,
  });
  return repo.listHealthCampaigns(ctx, companyUuid(companyId), {
    page: params.page,
    pageSize: params.pageSize,
    ...filter,
  });
}

export function getHealthCampaign(ctx: TenantContext, companyId: string, id: string) {
  return repo.getHealthCampaign(ctx, companyUuid(companyId), campaignUuid(id));
}

export function createHealthCampaign(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  const company = companyUuid(companyId);
  const values = toWrite(healthCampaignInputSchema.parse(input));
  return repo.createHealthCampaign(ctx, company, values, HEALTH_CAMPAIGN_CATALOG_VERSION);
}

export function updateHealthCampaign(
  ctx: TenantContext,
  companyId: string,
  id: string,
  input: unknown,
) {
  const company = companyUuid(companyId);
  const campaign = campaignUuid(id);
  const values = toWrite(healthCampaignInputSchema.parse(input));
  return repo.updateHealthCampaign(
    ctx,
    company,
    campaign,
    values,
    HEALTH_CAMPAIGN_CATALOG_VERSION,
  );
}

export function recordHealthCampaignExecution(
  ctx: TenantContext,
  companyId: string,
  id: string,
  input: unknown,
) {
  const company = companyUuid(companyId);
  const campaign = campaignUuid(id);
  const values = healthCampaignExecutionSchema.parse(input);
  assertNotFuture(values.performedOn);
  return repo.recordHealthCampaignExecution(
    ctx,
    company,
    campaign,
    {
      performedOn: values.performedOn,
      executionRecord: values.executionRecord,
      participantsCount: values.participantsCount ?? null,
      evidencePath: values.evidencePath ?? null,
    },
    HEALTH_CAMPAIGN_CATALOG_VERSION,
  );
}

export function deleteHealthCampaign(ctx: TenantContext, companyId: string, id: string) {
  return repo.deleteHealthCampaign(ctx, companyUuid(companyId), campaignUuid(id));
}

export function healthCampaignHistory(ctx: TenantContext, companyId: string, id: string) {
  return repo.listHealthCampaignHistory(ctx, companyUuid(companyId), campaignUuid(id));
}

/** "Sugerir a partir do catálogo": idempotente por (empresa, código, ano). */
export async function suggestHealthCampaigns(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  const company = companyUuid(companyId);
  const values = healthCampaignSuggestionSchema.parse(input);
  const result = await repo.suggestHealthCampaigns(
    ctx,
    company,
    suggestionRows(values),
    HEALTH_CAMPAIGN_CATALOG_VERSION,
  );
  return { year: values.year, ...result };
}

/** Campanhas não canceladas da empresa que cruzam o ciclo (conferência e composição do PCMSO). */
export function healthCampaignsInCycle(
  ctx: TenantContext,
  companyId: string,
  cycle: { start: string; end: string },
) {
  return repo.listHealthCampaignsInCycle(ctx, companyUuid(companyId), cycle);
}
