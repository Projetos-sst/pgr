import {
  pgTable,
  pgEnum,
  text,
  uuid,
  smallint,
  timestamp,
  index,
  uniqueIndex,
  check,
  pgPolicy,
} from "drizzle-orm/pg-core";
import { sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";

import { appRuntimeRole } from "../roles";
import { orgs } from "./orgs";
import { addressColumns } from "./address-columns";
import { actorCompanyScope } from "./access-scope-policy";
import {
  CAEPF_PATTERN_SOURCE,
  EMPLOYER_CPF_PATTERN_SOURCE,
  type CompanyRegistrationType,
} from "@/shared/domains/pgr/company-registration";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
// DDL de CHECK não aceita parâmetro: padrões literais do código (mesmo texto do domínio).
const caepfPattern = sql.raw(`'${CAEPF_PATTERN_SOURCE}'`);
const employerCpfPattern = sql.raw(`'${EMPLOYER_CPF_PATTERN_SOURCE}'`);

/** Situação cadastral da empresa (badge da listagem #188). */
export const companyStatus = pgEnum("company_status", ["active", "pending", "inactive"]);

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    cnpj: text("cnpj"),
    /**
     * NOB-110 (F6c1, 0120): documento da alínea a do ASO (NR-7 7.5.19.1 a), escolhido no cadastro
     * (D2.4). Legado = `cnpj` (default), sem backfill.
     */
    registrationType: text("registration_type")
      .$type<CompanyRegistrationType>()
      .notNull()
      .default("cnpj"),
    /** CAEPF do estabelecimento do empregador pessoa física: 14 dígitos; DV a conferir (D2.1). */
    caepf: text("caepf"),
    /** CPF do empregador pessoa física, só com CAEPF (S-2220 `tpInsc` 2, D2.2). */
    employerCpf: text("employer_cpf"),
    razaoSocial: text("razao_social").notNull(),
    nomeFantasia: text("nome_fantasia"),
    phone: text("phone"),
    email: text("email"),
    cnae: text("cnae"),
    mainActivity: text("main_activity"),
    riskGrade: smallint("risk_grade"),
    logoPath: text("logo_path"),
    website: text("website"),
    status: companyStatus("status").notNull().default("active"),
    // Classificação tributária do eSocial (S-1000 `classTrib`). Texto livre
    // (código eSocial) — evita catálogo enum extenso; nullable.
    taxClassification: text("tax_classification"),
    ...addressColumns(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_companies_id_org").on(table.id, table.orgId),
    index("idx_companies_org_id").on(table.orgId),
    uniqueIndex("uq_companies_org_id_cnpj").on(table.orgId, table.cnpj),
    check("companies_risk_grade_check", sql`risk_grade between 1 and 4`),
    uniqueIndex("uq_companies_org_caepf")
      .on(table.orgId, table.caepf)
      .where(sql`${table.caepf} is not null`),
    check(
      "ck_companies_registration",
      sql`${table.registrationType} in ('cnpj', 'caepf')
        and (${table.registrationType} <> 'caepf' or ${table.caepf} is not null)
        and (${table.caepf} is null or ${table.caepf} ~ ${caepfPattern})
        and (${table.employerCpf} is null or (${table.registrationType} = 'caepf' and ${table.employerCpf} ~ ${employerCpfPattern}))`,
    ),
    pgPolicy("companies_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("companies_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(table.id),
    }),
  ],
).enableRLS();

export type Company = InferSelectModel<typeof companies>;
export type NewCompany = InferInsertModel<typeof companies>;
