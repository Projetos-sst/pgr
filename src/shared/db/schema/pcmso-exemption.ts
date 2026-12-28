import { sql, type InferSelectModel } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  CompanySize,
  PcmsoExemptionEventKind,
} from "@/shared/domains/medicine/pcmso-exemption";

import { appRuntimeRole } from "../roles";
import { actorCompanyScope } from "./access-scope-policy";
import { companies } from "./companies";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actorIsOwner = sql`exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin'))`;
const optionalText = (col: unknown, min: number, max: number) =>
  sql`${col} is null or char_length(btrim(${col})) between ${sql.raw(String(min))} and ${sql.raw(String(max))}`;

/**
 * Declaração de dispensa do PCMSO (NOB-110, F6c1, lacuna 1; NR-01 1.8.6), por empresa. Só inclusão:
 * `declared` (porte, evidência, declaração digital do 1.6.1, GR no ato e o retrato do inventário) ou
 * `revoked` (motivo). A situação (em vigor, condições mudaram, vencida, revogada) é derivada na
 * leitura com os dados vivos. Ato do empregador: só o owner declara e revoga (D1.2). A dispensa
 * interessa ao PGR e à Medicina: leitura com qualquer dos dois módulos. Nada de saúde é gravado.
 */
export const companyPcmsoExemptionDeclarations = pgTable(
  "company_pcmso_exemption_declarations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    kind: text("kind").$type<PcmsoExemptionEventKind>().notNull(),
    companySize: text("company_size").$type<CompanySize>(),
    sizeEvidence: text("size_evidence"),
    digitalDeclarationOn: date("digital_declaration_on"),
    digitalDeclarationReference: text("digital_declaration_reference"),
    riskGradeSnapshot: smallint("risk_grade_snapshot"),
    /** Fontes e situação do inventário por GES no ato (sem nome de pessoa). */
    riskBasisSnapshot: jsonb("risk_basis_snapshot"),
    validFrom: date("valid_from").notNull(),
    validUntil: date("valid_until"),
    reason: text("reason"),
    declaredBy: text("declared_by").notNull(),
    declaredAt: timestamp("declared_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_pcmso_exemption_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    index("idx_pcmso_exemption_company").on(t.orgId, t.companyId, t.declaredAt),
    check(
      "ck_pcmso_exemption_kind",
      sql`(${t.kind} = 'declared'
          and ${t.companySize} in ('mei', 'me', 'epp')
          and char_length(btrim(${t.sizeEvidence})) between 3 and 500
          and ${t.digitalDeclarationOn} is not null
          and ${t.riskGradeSnapshot} between 1 and 2
          and jsonb_typeof(${t.riskBasisSnapshot}) = 'object'
          and ${t.validUntil} = (${t.validFrom} + interval '12 months' - interval '1 day')::date
          and ${t.digitalDeclarationOn} <= ${t.validFrom}
          and ${t.reason} is null)
        or (${t.kind} = 'revoked'
          and char_length(btrim(${t.reason})) between 10 and 2000
          and ${t.companySize} is null and ${t.sizeEvidence} is null
          and ${t.digitalDeclarationOn} is null and ${t.digitalDeclarationReference} is null
          and ${t.riskGradeSnapshot} is null and ${t.riskBasisSnapshot} is null
          and ${t.validUntil} is null)`,
    ),
    check(
      "ck_pcmso_exemption_reference",
      optionalText(t.digitalDeclarationReference, 3, 500),
    ),
    pgPolicy("pcmso_exemption_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    // R10: a dispensa interessa aos dois módulos (OR explícito numa policy restritiva).
    pgPolicy("pcmso_exemption_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`(${companyModuleScope(t.orgId, t.companyId, "medicine")} or ${companyModuleScope(t.orgId, t.companyId, "pgr")})`,
      withCheck: sql`(${companyModuleScope(t.orgId, t.companyId, "medicine")} or ${companyModuleScope(t.orgId, t.companyId, "pgr")})`,
    }),
    pgPolicy("pcmso_exemption_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("pcmso_exemption_owner_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${actorIsOwner} and ${t.declaredBy} = current_setting('app.current_actor', true)`,
    }),
  ],
).enableRLS();

export type CompanyPcmsoExemptionDeclaration = InferSelectModel<
  typeof companyPcmsoExemptionDeclarations
>;
