import { sql, type InferSelectModel } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { companies } from "./companies";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

export const healthCampaignStatus = pgEnum("health_campaign_status", [
  "planned",
  "in_progress",
  "done",
  "cancelled",
]);

/**
 * Campanhas e ações de saúde planejadas pela empresa (NOB-108; resposta do médico, P5). O
 * calendário do Ministério da Saúde é só SUGESTÃO (catálogo em código,
 * `domains/medicine/health-campaign-catalog.ts`): cada empresa planeja as suas, com os cinco campos
 * obrigatórios — tema, período, público-alvo, responsável e registro da realização (este, exigido
 * pelo CHECK quando a campanha é concluída). Ação administrativa de promoção da saúde: não há campo
 * de dado clínico individual (nome de trabalhador, diagnóstico). Exclusão só de campanha planejada
 * (policy de DELETE); as demais são canceladas.
 */
export const companyHealthCampaigns = pgTable(
  "company_health_campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    // Origem no catálogo (nula = campanha própria da empresa) e versão do catálogo na criação.
    catalogCode: text("catalog_code"),
    catalogVersion: text("catalog_version"),
    // Ano do planejamento (= ano do início do período); chave da sugestão idempotente.
    referenceYear: integer("reference_year").notNull(),
    theme: text("theme").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    targetAudience: text("target_audience").notNull(),
    responsibleName: text("responsible_name").notNull(),
    // Conta do escritório responsável (opcional; sem FK, conferida como membro na gravação).
    responsibleUserId: text("responsible_user_id"),
    status: healthCampaignStatus("status").notNull().default("planned"),
    objective: text("objective"),
    goal: text("goal"),
    indicator: text("indicator"),
    notes: text("notes"),
    // Registro da realização (P5): data, o que foi feito, nº de participantes e evidência.
    performedOn: date("performed_on"),
    executionRecord: text("execution_record"),
    participantsCount: integer("participants_count"),
    evidencePath: text("evidence_path"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_company_health_campaigns_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    // Alvo da FK composta do cronograma anual (NOB-110, F5a, 0114): ação ligada à campanha da
    // MESMA empresa e do mesmo escritório.
    unique("uq_company_health_campaigns_identity").on(t.id, t.orgId, t.companyId),
    // Sugestão do catálogo idempotente por (empresa, código, ano); NULL (campanha própria) não colide.
    uniqueIndex("uq_company_health_campaigns_catalog_year").on(
      t.orgId,
      t.companyId,
      t.catalogCode,
      t.referenceYear,
    ),
    index("idx_company_health_campaigns_period").on(t.orgId, t.companyId, t.periodStart),
    check(
      "ck_company_health_campaigns_catalog",
      sql`(${t.catalogCode} is null) = (${t.catalogVersion} is null) and (${t.catalogCode} is null or ${t.catalogCode} ~ '^[A-Z0-9][A-Z0-9-]{1,63}$')`,
    ),
    check(
      "ck_company_health_campaigns_required",
      sql`length(btrim(${t.theme})) between 1 and 200 and length(btrim(${t.targetAudience})) between 1 and 500 and length(btrim(${t.responsibleName})) between 1 and 200`,
    ),
    check(
      "ck_company_health_campaigns_period",
      sql`${t.periodEnd} >= ${t.periodStart} and ${t.referenceYear} = extract(year from ${t.periodStart})::int and ${t.referenceYear} between 2000 and 2100`,
    ),
    // "Registro da realização" (P5): concluída exige data e relato do que foi feito.
    check(
      "ck_company_health_campaigns_done",
      sql`${t.status} <> 'done' or (${t.performedOn} is not null and ${t.executionRecord} is not null and length(btrim(${t.executionRecord})) > 0)`,
    ),
    check(
      "ck_company_health_campaigns_participants",
      sql`${t.participantsCount} is null or ${t.participantsCount} >= 0`,
    ),
    pgPolicy("company_health_campaigns_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("company_health_campaigns_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Autoria = ator da sessão (nunca do cliente).
    pgPolicy("company_health_campaigns_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${t.updatedBy} = ${actor}`,
    }),
    pgPolicy("company_health_campaigns_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: sql`true`,
      withCheck: sql`${t.updatedBy} = ${actor}`,
    }),
    // Só campanha planejada sai do cadastro; iniciada, concluída ou cancelada fica (cancelar).
    pgPolicy("company_health_campaigns_delete", {
      as: "restrictive",
      for: "delete",
      to: appRuntimeRole,
      using: sql`${t.status} = 'planned'`,
    }),
  ],
).enableRLS();

export type CompanyHealthCampaign = InferSelectModel<typeof companyHealthCampaigns>;

export type HealthCampaignEventType =
  | "created"
  | "updated"
  | "status_changed"
  | "deleted";

/**
 * Histórico só inclusão das campanhas (NOB-108): cada criação, alteração, mudança de situação e
 * exclusão grava um retrato (`snapshot`) da campanha. Sem FK para a campanha, para o registro da
 * exclusão sobreviver; a empresa cascateia. Sem UPDATE/DELETE para o `app_runtime`.
 */
export const companyHealthCampaignEvents = pgTable(
  "company_health_campaign_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    eventType: text("event_type").$type<HealthCampaignEventType>().notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    snapshot: jsonb("snapshot").notNull(),
    actor: text("actor").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_company_health_campaign_events_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    index("idx_company_health_campaign_events_campaign").on(
      t.orgId,
      t.campaignId,
      t.occurredAt,
    ),
    check(
      "ck_company_health_campaign_events_type",
      sql`${t.eventType} in ('created','updated','status_changed','deleted')`,
    ),
    check(
      "ck_company_health_campaign_events_status",
      sql`(${t.fromStatus} is null or ${t.fromStatus} in ('planned','in_progress','done','cancelled')) and (${t.toStatus} is null or ${t.toStatus} in ('planned','in_progress','done','cancelled'))`,
    ),
    pgPolicy("company_health_campaign_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("company_health_campaign_events_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("company_health_campaign_events_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.actor} = ${actor}`,
    }),
  ],
).enableRLS();

export type CompanyHealthCampaignEvent = InferSelectModel<
  typeof companyHealthCampaignEvents
>;
