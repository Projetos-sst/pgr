import {
  pgTable,
  text,
  uuid,
  numeric,
  timestamp,
  index,
  pgPolicy,
  unique,
  integer,
  foreignKey,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";

import { appRuntimeRole } from "../roles";
import { orgs } from "./orgs";
import { companies } from "./companies";
import { workUnits } from "./work-units";
import { actorWorkUnitScope } from "./access-scope-policy";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;

export const ges = pgTable(
  "ges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id, { onDelete: "restrict" }),
    workUnitId: uuid("work_unit_id")
      .notNull()
      .references(() => workUnits.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    processDescription: text("process_description"),
    constructionType: text("construction_type"),
    ceilingHeight: numeric("ceiling_height"),
    floor: text("floor"),
    roof: text("roof"),
    lighting: text("lighting"),
    ventilation: text("ventilation"),
    otherCharacteristics: text("other_characteristics"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by"),
    previousVersionId: uuid("previous_version_id"),
    lineageId: uuid("lineage_id"),
    versionNumber: integer("version_number").notNull().default(1),
    exposedWorkersInformed: integer("exposed_workers_informed"),
    exposedWorkersReason: text("exposed_workers_reason"),
    exposedWorkersInformedBy: text("exposed_workers_informed_by"),
    exposedWorkersInformedAt: timestamp("exposed_workers_informed_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    check(
      "ges_exposed_workers_informed_positive",
      sql`${table.exposedWorkersInformed} is null or ${table.exposedWorkersInformed} > 0`,
    ),
    check(
      "ges_exposed_workers_all_or_none",
      sql`(${table.exposedWorkersInformed} is null and ${table.exposedWorkersReason} is null and ${table.exposedWorkersInformedBy} is null and ${table.exposedWorkersInformedAt} is null) or (${table.exposedWorkersInformed} is not null and ${table.exposedWorkersReason} is not null and ${table.exposedWorkersInformedBy} is not null and ${table.exposedWorkersInformedAt} is not null)`,
    ),
    check(
      "ges_exposed_workers_reason_min_length",
      sql`${table.exposedWorkersReason} is null or char_length(trim(${table.exposedWorkersReason})) >= 10`,
    ),
    foreignKey({
      name: "fk_ges_previous_version",
      columns: [table.previousVersionId],
      foreignColumns: [table.id],
    }).onDelete("restrict"),
    uniqueIndex("uq_ges_previous_version_live")
      .on(table.previousVersionId)
      .where(sql`${table.deletedAt} is null and ${table.previousVersionId} is not null`),
    index("idx_ges_lineage_id").on(table.lineageId),
    pgPolicy("ges_live", {
      as: "restrictive",
      for: "select",
      to: appRuntimeRole,
      using: sql`${table.deletedAt} is null`,
    }),
    pgPolicy("ges_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorWorkUnitScope(table.companyId, table.workUnitId),
    }),
    // NOB-110 (F6c2, 0122): alvo das FKs compostas por escritório e empresa (requisitos de
    // imunização por GES).
    unique("uq_ges_identity").on(table.id, table.orgId, table.companyId),
    index("idx_ges_org_id").on(table.orgId),
    index("idx_ges_company_id").on(table.companyId),
    index("idx_ges_work_unit_id").on(table.workUnitId),
    pgPolicy("ges_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

export type Ges = InferSelectModel<typeof ges>;
export type NewGes = InferInsertModel<typeof ges>;
