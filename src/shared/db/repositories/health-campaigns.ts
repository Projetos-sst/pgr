import "server-only";

import { and, asc, count, desc, eq, gte, lte, ne, sql, type SQL } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  canChangeHealthCampaignStatus,
  HEALTH_CAMPAIGN_DELETE_ONLY_PLANNED_MESSAGE,
  HEALTH_CAMPAIGN_DUPLICATE_MESSAGE,
  HEALTH_CAMPAIGN_EXECUTION_LOCKED_MESSAGE,
  HEALTH_CAMPAIGN_RESPONSIBLE_MESSAGE,
  healthCampaignTransitionMessage,
  isEligibleCampaignResponsible,
  type HealthCampaignStatus,
} from "@/shared/domains/medicine/health-campaigns";
import { toDomainRole } from "@/shared/tenant/roles";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import {
  companyHealthCampaignEvents as events,
  companyHealthCampaigns as campaigns,
  type CompanyHealthCampaign,
  type CompanyHealthCampaignEvent,
  type HealthCampaignEventType,
} from "../schema/health-campaigns";
import { orgMemberships } from "../schema/org-memberships";
import { pcmsoScheduleActions } from "../schema/pcmso-action-schedule";
import { assertCompanyModuleTx } from "./company-modules";
import { auditedTenantWrite } from "./audited-write";

/**
 * Campanhas de saúde da empresa (NOB-108). Toda leitura e escrita confere empresa do tenant e
 * Medicina habilitada (a RLS repete); o ator da sessão vai para o banco (autoria e histórico).
 * Cada escrita grava, na mesma transação, o evento só inclusão com o retrato da campanha.
 */
async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

async function assertCompany(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  await assertCompanyModuleTx(tx, orgId, companyId, "medicine");
}

/**
 * Campos graváveis (o servidor completa tenant, empresa, ano, versão do catálogo e autoria).
 * `catalogCode`: `undefined` mantém o vínculo atual (só na alteração); `null` desvincula.
 */
export type HealthCampaignWrite = {
  catalogCode: string | null | undefined;
  theme: string;
  periodStart: string;
  periodEnd: string;
  targetAudience: string;
  responsibleName: string;
  responsibleUserId: string | null;
  status: HealthCampaignStatus;
  objective: string | null;
  goal: string | null;
  indicator: string | null;
  notes: string | null;
  performedOn: string | null;
  executionRecord: string | null;
  participantsCount: number | null;
  evidencePath: string | null;
};

export type HealthCampaignExecutionWrite = {
  performedOn: string;
  executionRecord: string;
  participantsCount: number | null;
  evidencePath: string | null;
};

const scoped = (orgId: string, companyId: string) =>
  and(eq(campaigns.orgId, orgId), eq(campaigns.companyId, companyId));

async function findTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  id: string,
  { lock = false } = {},
): Promise<CompanyHealthCampaign> {
  const query = tx
    .select()
    .from(campaigns)
    .where(and(scoped(orgId, companyId), eq(campaigns.id, id)))
    .limit(1);
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new NotFoundError();
  return row;
}

async function recordEventTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  row: CompanyHealthCampaign,
  eventType: HealthCampaignEventType,
  fromStatus: HealthCampaignStatus | null,
) {
  await tx.insert(events).values({
    orgId: row.orgId,
    companyId: row.companyId,
    campaignId: row.id,
    eventType,
    fromStatus,
    toStatus: eventType === "deleted" ? null : row.status,
    snapshot: JSON.parse(JSON.stringify(row)),
    actor: ctx.userId,
  });
}

/**
 * Conta indicada como responsável: equipe do escritório (administrador ou colaborador) sem
 * restrição de empresa ou restrita a esta mesma empresa. `null` (sem conta) é sempre aceito.
 */
async function assertResponsibleTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  userId: string | null,
) {
  if (!userId) return;
  const [member] = await tx
    .select({
      role: orgMemberships.role,
      scopedCompanyId: orgMemberships.scopedCompanyId,
    })
    .from(orgMemberships)
    .where(and(eq(orgMemberships.orgId, orgId), eq(orgMemberships.userId, userId)))
    .limit(1);
  if (
    !member ||
    !isEligibleCampaignResponsible(
      { role: toDomainRole(member.role), scopedCompanyId: member.scopedCompanyId },
      companyId,
    )
  )
    throw new ValidationError(HEALTH_CAMPAIGN_RESPONSIBLE_MESSAGE, {
      responsibleUserId: HEALTH_CAMPAIGN_RESPONSIBLE_MESSAGE,
    });
}

function assertTransition(from: HealthCampaignStatus, to: HealthCampaignStatus) {
  if (!canChangeHealthCampaignStatus(from, to)) {
    const message = healthCampaignTransitionMessage(from, to);
    throw new ValidationError(message, { status: message });
  }
}

const EXECUTION_FIELDS = [
  "performedOn",
  "executionRecord",
  "participantsCount",
  "evidencePath",
] as const;

function isCatalogYearConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current !== "object") return false;
    const pg = current as { code?: string; constraint_name?: string; cause?: unknown };
    if (
      pg.code === "23505" &&
      pg.constraint_name === "uq_company_health_campaigns_catalog_year"
    )
      return true;
    current = pg.cause;
  }
  return false;
}

async function mapConflict<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isCatalogYearConflict(error))
      throw new DuplicateError(HEALTH_CAMPAIGN_DUPLICATE_MESSAGE, {
        field: "catalogCode",
      });
    throw error;
  }
}

const yearOf = (isoDate: string) => Number(isoDate.slice(0, 4));

export type ListHealthCampaignsParams = PageParams & {
  year?: number;
  status?: HealthCampaignStatus;
};

/**
 * Campanhas da empresa, por início do período e tema. O filtro de ano traz as campanhas cujo
 * período cruza o ano (ex.: dezembro a janeiro aparece nos dois anos); filtro de situação.
 */
export async function listHealthCampaigns(
  ctx: TenantContext,
  companyId: string,
  params: ListHealthCampaignsParams = {},
): Promise<Paginated<CompanyHealthCampaign>> {
  const { limit, offset } = resolvePageParams(params);
  return actorTx(ctx, async (tx) => {
    await assertCompany(tx, ctx.tenantId, companyId);
    const filters: SQL[] = [scoped(ctx.tenantId, companyId)!];
    if (params.year)
      filters.push(
        lte(campaigns.periodStart, `${params.year}-12-31`),
        gte(campaigns.periodEnd, `${params.year}-01-01`),
      );
    if (params.status) filters.push(eq(campaigns.status, params.status));
    const where = and(...filters);
    const [{ total }] = await tx.select({ total: count() }).from(campaigns).where(where);
    const rows = await tx
      .select()
      .from(campaigns)
      .where(where)
      .orderBy(asc(campaigns.periodStart), asc(campaigns.theme), asc(campaigns.id))
      .limit(limit)
      .offset(offset);
    return { rows, total };
  });
}

/**
 * Campanhas não canceladas cujo período cruza o ciclo (limites inclusivos): base da conferência e
 * da composição do PCMSO. Nunca o catálogo.
 */
export async function listHealthCampaignsInCycle(
  ctx: TenantContext,
  companyId: string,
  cycle: { start: string; end: string },
): Promise<CompanyHealthCampaign[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompany(tx, ctx.tenantId, companyId);
    return tx
      .select()
      .from(campaigns)
      .where(
        and(
          scoped(ctx.tenantId, companyId),
          ne(campaigns.status, "cancelled"),
          lte(campaigns.periodStart, cycle.end),
          gte(campaigns.periodEnd, cycle.start),
        ),
      )
      .orderBy(asc(campaigns.periodStart), asc(campaigns.theme), asc(campaigns.id));
  });
}

export async function getHealthCampaign(
  ctx: TenantContext,
  companyId: string,
  id: string,
): Promise<CompanyHealthCampaign> {
  return actorTx(ctx, async (tx) => {
    await assertCompany(tx, ctx.tenantId, companyId);
    return findTx(tx, ctx.tenantId, companyId, id);
  });
}

export async function createHealthCampaign(
  ctx: TenantContext,
  companyId: string,
  values: HealthCampaignWrite,
  catalogVersion: string,
): Promise<CompanyHealthCampaign> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.health_campaigns.create_rejected",
    () =>
      mapConflict(() =>
        actorTx(ctx, async (tx) => {
          await assertCompany(tx, ctx.tenantId, companyId);
          await assertResponsibleTx(
            tx,
            ctx.tenantId,
            companyId,
            values.responsibleUserId,
          );
          const [created] = await tx
            .insert(campaigns)
            .values({
              ...values,
              catalogCode: values.catalogCode ?? null,
              orgId: ctx.tenantId,
              companyId,
              catalogVersion: values.catalogCode ? catalogVersion : null,
              referenceYear: yearOf(values.periodStart),
              createdBy: ctx.userId,
              updatedBy: ctx.userId,
            })
            .returning();
          await recordEventTx(tx, ctx, created, "created", null);
          return created;
        }),
      ),
  );
}

async function applyUpdateTx(
  tx: TenantTransaction,
  ctx: TenantContext,
  before: CompanyHealthCampaign,
  values: Partial<HealthCampaignWrite>,
  catalogVersion: string,
) {
  const catalogCode =
    values.catalogCode === undefined ? before.catalogCode : values.catalogCode;
  const periodStart = values.periodStart ?? before.periodStart;
  const [updated] = await tx
    .update(campaigns)
    .set({
      ...values,
      catalogCode,
      // Mesmo código mantém a versão do catálogo de quando foi criado; código novo leva a atual.
      catalogVersion: !catalogCode
        ? null
        : catalogCode === before.catalogCode
          ? before.catalogVersion
          : catalogVersion,
      referenceYear: yearOf(periodStart),
      updatedBy: ctx.userId,
    })
    .where(and(eq(campaigns.orgId, before.orgId), eq(campaigns.id, before.id)))
    .returning();
  await recordEventTx(
    tx,
    ctx,
    updated,
    updated.status === before.status ? "updated" : "status_changed",
    before.status,
  );
  return updated;
}

export async function updateHealthCampaign(
  ctx: TenantContext,
  companyId: string,
  id: string,
  values: HealthCampaignWrite,
  catalogVersion: string,
): Promise<CompanyHealthCampaign> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.health_campaigns.update_rejected",
    () =>
      mapConflict(() =>
        actorTx(ctx, async (tx) => {
          await assertCompany(tx, ctx.tenantId, companyId);
          const before = await findTx(tx, ctx.tenantId, companyId, id, { lock: true });
          assertTransition(before.status, values.status);
          // Realizada: o registro da realização só muda pelo registro da realização (PUT dele).
          if (
            before.status === "done" &&
            EXECUTION_FIELDS.some((field) => (values[field] ?? null) !== before[field])
          )
            throw new ValidationError(HEALTH_CAMPAIGN_EXECUTION_LOCKED_MESSAGE);
          // Só confere o responsável quando ele muda (membro antigo que perdeu acesso não trava a edição).
          if (values.responsibleUserId !== before.responsibleUserId)
            await assertResponsibleTx(
              tx,
              ctx.tenantId,
              companyId,
              values.responsibleUserId,
            );
          return applyUpdateTx(tx, ctx, before, values, catalogVersion);
        }),
      ),
  );
}

/**
 * Registro da realização (P5): conclui a campanha planejada ou em andamento, ou corrige o registro
 * de campanha já realizada (continua não vazio). Cancelada não recebe registro.
 */
export async function recordHealthCampaignExecution(
  ctx: TenantContext,
  companyId: string,
  id: string,
  values: HealthCampaignExecutionWrite,
  catalogVersion: string,
): Promise<CompanyHealthCampaign> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.health_campaigns.execution_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        await assertCompany(tx, ctx.tenantId, companyId);
        const before = await findTx(tx, ctx.tenantId, companyId, id, { lock: true });
        if (before.status === "cancelled")
          throw new ValidationError(
            "Campanha cancelada não recebe registro de realização. Reabra a campanha (situação planejada ou em andamento) antes de registrar.",
          );
        return applyUpdateTx(
          tx,
          ctx,
          before,
          { ...values, status: "done" },
          catalogVersion,
        );
      }),
  );
}

export const HEALTH_CAMPAIGN_IN_SCHEDULE_MESSAGE =
  "Campanha vinculada a uma ação do cronograma anual do PCMSO não é excluída. Cancele a campanha ou exclua a ação (ciclo em rascunho).";

/** Exclui só campanha planejada (a RLS repete); as demais são canceladas, não excluídas. */
export async function deleteHealthCampaign(
  ctx: TenantContext,
  companyId: string,
  id: string,
): Promise<void> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.health_campaigns.delete_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        await assertCompany(tx, ctx.tenantId, companyId);
        const before = await findTx(tx, ctx.tenantId, companyId, id, { lock: true });
        if (before.status !== "planned")
          throw new ValidationError(HEALTH_CAMPAIGN_DELETE_ONLY_PLANNED_MESSAGE);
        // NOB-110 (F5a): campanha ligada a uma ação do cronograma anual fica (a FK também barra).
        const [linked] = await tx
          .select({ id: pcmsoScheduleActions.id })
          .from(pcmsoScheduleActions)
          .where(
            and(
              eq(pcmsoScheduleActions.orgId, ctx.tenantId),
              eq(pcmsoScheduleActions.healthCampaignId, id),
            ),
          )
          .limit(1);
        if (linked) throw new EntityInUseError(HEALTH_CAMPAIGN_IN_SCHEDULE_MESSAGE);
        const deleted = await tx
          .delete(campaigns)
          .where(and(eq(campaigns.orgId, ctx.tenantId), eq(campaigns.id, id)))
          .returning({ id: campaigns.id });
        if (!deleted.length)
          throw new ValidationError(HEALTH_CAMPAIGN_DELETE_ONLY_PLANNED_MESSAGE);
        await recordEventTx(tx, ctx, before, "deleted", before.status);
      }),
  );
}

/**
 * Sugestão a partir do catálogo: cria as campanhas planejadas que ainda não existem para
 * (empresa, código, ano); as existentes ficam como estão (idempotente, também sob concorrência,
 * pelo índice único).
 */
export async function suggestHealthCampaigns(
  ctx: TenantContext,
  companyId: string,
  rows: {
    catalogCode: string;
    theme: string;
    periodStart: string;
    periodEnd: string;
    targetAudience: string;
    responsibleName: string;
  }[],
  catalogVersion: string,
): Promise<{ created: CompanyHealthCampaign[]; skipped: string[] }> {
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.health_campaigns.suggest_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        await assertCompany(tx, ctx.tenantId, companyId);
        const created: CompanyHealthCampaign[] = [];
        const skipped: string[] = [];
        for (const row of rows) {
          const [inserted] = await tx
            .insert(campaigns)
            .values({
              ...row,
              orgId: ctx.tenantId,
              companyId,
              catalogVersion,
              referenceYear: yearOf(row.periodStart),
              status: "planned",
              createdBy: ctx.userId,
              updatedBy: ctx.userId,
            })
            .onConflictDoNothing()
            .returning();
          if (!inserted) {
            skipped.push(row.catalogCode);
            continue;
          }
          await recordEventTx(tx, ctx, inserted, "created", null);
          created.push(inserted);
        }
        return { created, skipped };
      }),
  );
}

/**
 * Histórico (só inclusão) de uma campanha, do mais recente ao mais antigo. Campanha excluída
 * mantém o histórico, com o evento de exclusão; id sem campanha nem evento → `NOT_FOUND`.
 */
export async function listHealthCampaignHistory(
  ctx: TenantContext,
  companyId: string,
  id: string,
): Promise<CompanyHealthCampaignEvent[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompany(tx, ctx.tenantId, companyId);
    const rows = await tx
      .select()
      .from(events)
      .where(
        and(
          eq(events.orgId, ctx.tenantId),
          eq(events.companyId, companyId),
          eq(events.campaignId, id),
        ),
      )
      .orderBy(desc(events.occurredAt), desc(events.id));
    if (!rows.length) throw new NotFoundError();
    return rows;
  });
}
