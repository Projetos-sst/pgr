import {
  pgTable,
  pgEnum,
  text,
  uuid,
  integer,
  date,
  timestamp,
  index,
  unique,
  pgPolicy,
  check,
} from "drizzle-orm/pg-core";
import { sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";

import { appRuntimeRole } from "../roles";
import { orgs } from "./orgs";
import { companies } from "./companies";
import { workUnits } from "./work-units";
import { ges } from "./ges";
import { companyModuleScope } from "./module-policy";
import { actorWorkUnitScope } from "./access-scope-policy";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;

/** Tipo de registro do responsável técnico pelo PGR. */
export const pgrRegistrationType = pgEnum("pgr_registration_type", [
  "crm",
  "crea",
  "mte",
  "not_applicable",
]);

/**
 * Documento PGR (Programa de Gerenciamento de Riscos). Informações básicas:
 * empresa/obra, responsável/coordenador, registro técnico e datas de emissão e
 * validade. O PGR não inventaria riscos: vincula GES (via `pgr_ges`) e agrega os
 * riscos já inventariados nos GES da obra.
 */
export const pgr = pgTable(
  "pgr",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "cascade" }),
    // "Obra" = unidade de trabalho (opcional; SET NULL preserva o PGR se a obra sair).
    workUnitId: uuid("work_unit_id").references(() => workUnits.id, {
      onDelete: "set null",
    }),
    responsible: text("responsible"),
    registrationType: pgrRegistrationType("registration_type")
      .notNull()
      .default("not_applicable"),
    registrationNumber: text("registration_number"),
    issuedAt: date("issued_at"),
    validUntil: date("valid_until"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    // Autor do documento (Clerk userId; sem FK — `users` tem RLS própria e é lido
    // via admin client fora do app_runtime). Nullable: linhas antigas ficam sem autor.
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_pgr_org_id").on(table.orgId),
    pgPolicy("pgr_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(table.orgId, table.companyId, "pgr"),
      withCheck: companyModuleScope(table.orgId, table.companyId, "pgr"),
    }),
    pgPolicy("pgr_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorWorkUnitScope(table.companyId, table.workUnitId),
    }),
    index("idx_pgr_company_id").on(table.companyId),
    pgPolicy("pgr_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

/** Vínculo PGR ↔ GES (N:N). `unique(org_id, pgr_id, ges_id)` impede vínculo duplicado. */
export const pgrGes = pgTable(
  "pgr_ges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    pgrId: uuid("pgr_id")
      .notNull()
      .references(() => pgr.id, { onDelete: "cascade" }),
    gesId: uuid("ges_id")
      .notNull()
      .references(() => ges.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_pgr_ges_org_id").on(table.orgId),
    pgPolicy("pgr_ges_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
      withCheck: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
    }),
    pgPolicy("pgr_ges_same_company", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`exists (select 1 from public.pgr parent join public.ges g on g.id = ${table.gesId} and g.org_id = ${table.orgId} and g.company_id = parent.company_id where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
    }),
    index("idx_pgr_ges_pgr_id").on(table.pgrId),
    index("idx_pgr_ges_ges_id").on(table.gesId),
    unique("uq_pgr_ges_org_pgr_ges").on(table.orgId, table.pgrId, table.gesId),
    pgPolicy("pgr_ges_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

export const pgrGesExposedSnapshots = pgTable(
  "pgr_ges_exposed_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    pgrId: uuid("pgr_id")
      .notNull()
      .references(() => pgr.id, { onDelete: "cascade" }),
    gesId: uuid("ges_id")
      .notNull()
      .references(() => ges.id, { onDelete: "restrict" }),
    computed: integer("computed").notNull(),
    informed: integer("informed"),
    effective: integer("effective").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_pgr_ges_exposed_snapshots_org_pgr").on(table.orgId, table.pgrId),
    index("idx_pgr_ges_exposed_snapshots_ges_id").on(table.gesId),
    unique("uq_pgr_ges_exposed_snapshots_org_pgr_ges").on(
      table.orgId,
      table.pgrId,
      table.gesId,
    ),
    pgPolicy("pgr_ges_exposed_snapshots_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
      withCheck: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
    }),
    pgPolicy("pgr_ges_exposed_snapshots_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

/**
 * Versões congeladas do PGR emitido (NOB-130, 0137). Cada vez que o PGR fica travado (assinatura
 * ou publicação) a fonte do documento (`getPgrGenerationSnapshot`: consolidada, extras,
 * metodologia e textos) é gravada aqui, no mesmo ato e sob o lock da linha do PGR. O DOCX/PDF de
 * PGR travado sai SEMPRE da versão mais recente, nunca dos dados atuais. Append-only: o
 * `app_runtime` só tem SELECT e INSERT; reabrir o PGR (nova solicitação de assinatura) cria uma
 * versão nova na próxima trava e não altera a anterior. `snapshot_json` é texto (não jsonb) para
 * preservar a ordem das chaves e o hash `snapshot_sha256` byte a byte.
 */
export const pgrFrozenVersions = pgTable(
  "pgr_frozen_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    pgrId: uuid("pgr_id")
      .notNull()
      .references(() => pgr.id, { onDelete: "no action" }),
    versionNumber: integer("version_number").notNull(),
    lockKey: text("lock_key").notNull(),
    reason: text("reason").notNull(),
    signatureRequestId: uuid("signature_request_id"),
    snapshotJson: text("snapshot_json").notNull(),
    snapshotSha256: text("snapshot_sha256").notNull(),
    frozenBy: text("frozen_by"),
    frozenAt: timestamp("frozen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_pgr_frozen_versions_org_pgr").on(table.orgId, table.pgrId),
    unique("uq_pgr_frozen_versions_number").on(
      table.orgId,
      table.pgrId,
      table.versionNumber,
    ),
    unique("uq_pgr_frozen_versions_lock_key").on(table.orgId, table.pgrId, table.lockKey),
    check(
      "pgr_frozen_versions_reason",
      sql`${table.reason} in ('signed', 'published', 'backfill')`,
    ),
    check("pgr_frozen_versions_version_positive", sql`${table.versionNumber} > 0`),
    check("pgr_frozen_versions_sha256", sql`${table.snapshotSha256} ~ '^[a-f0-9]{64}$'`),
    pgPolicy("pgr_frozen_versions_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
      withCheck: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
    }),
    pgPolicy("pgr_frozen_versions_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

/**
 * Histórico de revisões/versões do PGR (metadados de versão: número, data, notas).
 * `unique(org_id, pgr_id, revision_number)` impede número de revisão repetido.
 */
export const pgrRevisions = pgTable(
  "pgr_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    pgrId: uuid("pgr_id")
      .notNull()
      .references(() => pgr.id, { onDelete: "cascade" }),
    revisionNumber: integer("revision_number").notNull(),
    revisedAt: date("revised_at").notNull().defaultNow(),
    notes: text("notes"),
    // Arquivamento (#46): null = revisão ativa; preenchido = quando foi arquivada.
    // Segue o padrão de `pgr.published_at` (0028) em vez de um boolean `archived`.
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_pgr_revisions_org_id").on(table.orgId),
    pgPolicy("pgr_revisions_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
      withCheck: sql`exists (select 1 from public.pgr parent where parent.id = ${table.pgrId} and parent.org_id = ${table.orgId})`,
    }),
    index("idx_pgr_revisions_pgr_id").on(table.pgrId),
    unique("uq_pgr_revisions_org_pgr_number").on(
      table.orgId,
      table.pgrId,
      table.revisionNumber,
    ),
    pgPolicy("pgr_revisions_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

export type Pgr = InferSelectModel<typeof pgr>;
export type NewPgr = InferInsertModel<typeof pgr>;
export type PgrGes = InferSelectModel<typeof pgrGes>;
export type NewPgrGes = InferInsertModel<typeof pgrGes>;
export type PgrGesExposedSnapshot = InferSelectModel<typeof pgrGesExposedSnapshots>;
export type NewPgrGesExposedSnapshot = InferInsertModel<typeof pgrGesExposedSnapshots>;
export type PgrFrozenVersion = InferSelectModel<typeof pgrFrozenVersions>;
export type PgrRevision = InferSelectModel<typeof pgrRevisions>;
export type NewPgrRevision = InferInsertModel<typeof pgrRevisions>;
