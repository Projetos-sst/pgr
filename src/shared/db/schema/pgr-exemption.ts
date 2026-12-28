import { sql, type InferSelectModel } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  CompanySize,
  ExemptionEventKind,
} from "@/shared/domains/exemption/exemption-common";

import { appRuntimeRole } from "../roles";
import { actorCompanyScope } from "./access-scope-policy";
import { companies } from "./companies";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actorIsOwner = sql`exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin'))`;

export const companyPgrExemptionDeclarations = pgTable(
  "company_pgr_exemption_declarations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    kind: text("kind").$type<ExemptionEventKind>().notNull(),
    legalBasis: text("legal_basis").notNull().default("NR-01 1.8.4"),
    companySize: text("company_size").$type<CompanySize>(),
    sizeEvidence: text("size_evidence"),
    digitalDeclarationOn: date("digital_declaration_on"),
    digitalDeclarationReference: text("digital_declaration_reference"),
    riskGradeSnapshot: smallint("risk_grade_snapshot"),
    reason: text("reason"),
    declaredBy: text("declared_by").notNull(),
    declaredAt: timestamp("declared_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_pgr_exemption_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    index("idx_pgr_exemption_company").on(t.orgId, t.companyId, t.declaredAt),
    check(
      "ck_pgr_exemption_kind",
      sql`(${t.kind} = 'declared'
          and ${t.companySize} in ('me', 'epp')
          and char_length(btrim(${t.sizeEvidence})) between 3 and 500
          and ${t.digitalDeclarationOn} is not null
          and ${t.riskGradeSnapshot} between 1 and 2
          and ${t.reason} is null)
        or (${t.kind} = 'revoked'
          and char_length(btrim(${t.reason})) between 10 and 2000
          and ${t.companySize} is null and ${t.sizeEvidence} is null
          and ${t.digitalDeclarationOn} is null and ${t.digitalDeclarationReference} is null
          and ${t.riskGradeSnapshot} is null)`,
    ),
    check(
      "ck_pgr_exemption_reference",
      sql`${t.digitalDeclarationReference} is null or char_length(btrim(${t.digitalDeclarationReference})) between 3 and 500`,
    ),
    pgPolicy("pgr_exemption_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("pgr_exemption_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "pgr"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "pgr"),
    }),
    pgPolicy("pgr_exemption_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("pgr_exemption_owner_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${actorIsOwner} and ${t.declaredBy} = current_setting('app.current_actor', true)`,
    }),
  ],
).enableRLS();

export type CompanyPgrExemptionDeclaration = InferSelectModel<
  typeof companyPgrExemptionDeclarations
>;
