import { sql, type InferSelectModel, type SQLWrapper } from "drizzle-orm";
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
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { CID_PATTERN_SOURCE } from "@/shared/domains/medicine/cat-notice";
import type {
  EvidenceType,
  ImmunizationRecordKind,
  NotAdministeredReason,
  RequirementStatus,
} from "@/shared/domains/medicine/immunization";
import { CPF_PATTERN_SOURCE } from "@/shared/domains/medicine/pgr-communication";

import { appRuntimeRole } from "../roles";
import { actorCompanyScope, actorModuleScope } from "./access-scope-policy";
import { companies } from "./companies";
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import { employees } from "./employees";
import { ges } from "./ges";
import { medicos } from "./medicos";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;
// DDL de CHECK não aceita parâmetro: padrões literais do código (mesmo texto do domínio).
const cidPattern = sql.raw(`'${CID_PATTERN_SOURCE}'`);
const cpfPattern = sql.raw(`'${CPF_PATTERN_SOURCE}'`);
const DOSE_LABELS_SQL = sql.raw(
  [...Array.from({ length: 10 }, (_, i) => `'${i + 1}'`), "'single'", "'booster'"].join(
    ",",
  ),
);

/**
 * Conta da sessão é clínica (identidade verificada, função central) e o médico `medico` (ou
 * qualquer dos dela, sem `medico`) é o coordenador do PCMSO EM VIGOR hoje da empresa.
 */
const coordinatorInForce = (
  orgId: SQLWrapper,
  companyId: SQLWrapper,
  medico?: SQLWrapper,
) =>
  sql`exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = ${orgId} and a.company_id = ${companyId}${medico ? sql` and a.medico_id = ${medico}` : sql``}
      and ${coordinatorAssignmentInForceToday("a")}
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))`;

/** Ator da sessão é da equipe do escritório (owner/collaborator). */
const staffActor = (orgId: SQLWrapper) =>
  sql`exists (select 1 from public.org_memberships om where om.org_id = ${orgId}
    and om.user_id = ${actor} and om.role in ('owner','collaborator','org:admin','org:member'))`;

/** Conta da sessão tem acesso clínico efetivo (algum profissional verificado) no escritório. */
const clinicalActor = (orgId: SQLWrapper) =>
  sql`exists (select 1 from public.actor_clinical_medico_ids(${orgId}))`;

/**
 * Requisito de imunização por GES (NOB-110, F6c2, lacuna 8; NR-7 7.3.2 l). Ato do coordenador do
 * PCMSO em vigor da empresa (conta clínica verificada): o sistema não tem lista vacina × risco
 * (D8.1) e não sugere esquema (D8.4). A referência normativa é texto obrigatório. Alteração só do
 * esquema, da referência e do risco ligado; GES, vacina e autoria não mudam (gatilho). Retirar é
 * `status = 'retired'`, definitivo; sem DELETE. Não é dado de saúde de pessoa.
 */
export const occupationalImmunizationRequirements = pgTable(
  "occupational_immunization_requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    gesId: uuid("ges_id").notNull(),
    vaccineName: text("vaccine_name").notNull(),
    requiredDoses: smallint("required_doses").notNull(),
    boosterMonths: smallint("booster_months"),
    basisReference: text("basis_reference").notNull(),
    linkedRiskDescription: text("linked_risk_description"),
    status: text("status").$type<RequirementStatus>().notNull().default("active"),
    createdByMedicoId: uuid("created_by_medico_id").notNull(),
    updatedByMedicoId: uuid("updated_by_medico_id").notNull(),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "fk_immunization_requirements_ges",
      columns: [t.gesId, t.orgId, t.companyId],
      foreignColumns: [ges.id, ges.orgId, ges.companyId],
      // Revisão P2: o requisito é configuração do programa e cai com o GES. A guarda de saúde
      // são os registros (FK RESTRICT ao trabalhador e à empresa + conferência na exclusão).
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_immunization_requirements_created_medico",
      columns: [t.createdByMedicoId, t.orgId],
      foreignColumns: [medicos.id, medicos.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_immunization_requirements_updated_medico",
      columns: [t.updatedByMedicoId, t.orgId],
      foreignColumns: [medicos.id, medicos.orgId],
    }).onDelete("restrict"),
    index("idx_immunization_requirements_company").on(t.orgId, t.companyId, t.gesId),
    check(
      "ck_immunization_requirements_values",
      sql`char_length(btrim(${t.vaccineName})) between 2 and 200
        and ${t.requiredDoses} between 1 and 10
        and (${t.boosterMonths} is null or ${t.boosterMonths} between 1 and 240)
        and char_length(btrim(${t.basisReference})) between 10 and 1000
        and (${t.linkedRiskDescription} is null or char_length(btrim(${t.linkedRiskDescription})) between 1 and 500)
        and ${t.vaccineName} !~ ${cpfPattern} and ${t.basisReference} !~ ${cpfPattern}
        and (${t.linkedRiskDescription} is null or ${t.linkedRiskDescription} !~ ${cpfPattern})`,
    ),
    check(
      "ck_immunization_requirements_status",
      sql`${t.status} in ('active','retired') and (${t.status} = 'retired') = (${t.retiredAt} is not null)`,
    ),
    pgPolicy("immunization_requirements_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("immunization_requirements_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("immunization_requirements_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    // D8.1: só o coordenador em vigor, em nome do próprio médico, pela conta da sessão.
    pgPolicy("immunization_requirements_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${t.updatedBy} = ${actor}
        and ${t.createdByMedicoId} = ${t.updatedByMedicoId}
        and ${coordinatorInForce(t.orgId, t.companyId, t.createdByMedicoId)}`,
    }),
    pgPolicy("immunization_requirements_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: coordinatorInForce(t.orgId, t.companyId),
      withCheck: sql`${t.updatedBy} = ${actor}
        and ${coordinatorInForce(t.orgId, t.companyId, t.updatedByMedicoId)}`,
    }),
  ],
).enableRLS();

export type OccupationalImmunizationRequirement = InferSelectModel<
  typeof occupationalImmunizationRequirements
>;

/**
 * Registro de imunização por trabalhador (NOB-110, F6c2, lacuna 8). Só inclusão: `dose` (rótulo,
 * data não futura, comprovação), `not_administered` (só a categoria: recusa ou motivo médico,
 * D8.3) ou `voided` (anula outro registro do mesmo trabalhador, com motivo; nunca anula uma
 * anulação; um registro é anulado uma vez). Nenhum UPDATE nem DELETE no `app_runtime`. A empresa
 * é a do trabalhador no registro (gatilho) e governa o acesso (módulo de Medicina e área de saúde
 * da conta). Inclui: equipe do escritório ou conta clínica (D8.2). Guarda com o trabalhador e a
 * empresa (FKs `RESTRICT`).
 */
export const occupationalImmunizationRecords = pgTable(
  "occupational_immunization_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    vaccineName: text("vaccine_name").notNull(),
    kind: text("kind").$type<ImmunizationRecordKind>().notNull(),
    doseLabel: text("dose_label"),
    administeredOn: date("administered_on"),
    evidenceType: text("evidence_type").$type<EvidenceType>(),
    notAdministeredReason: text("not_administered_reason").$type<NotAdministeredReason>(),
    voidsId: uuid("voids_id"),
    voidReason: text("void_reason"),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_immunization_records_employee",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_immunization_records_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    unique("uq_immunization_records_identity").on(t.id, t.orgId, t.employeeId),
    foreignKey({
      name: "fk_immunization_records_voids",
      columns: [t.voidsId, t.orgId, t.employeeId],
      foreignColumns: [t.id, t.orgId, t.employeeId],
    }).onDelete("restrict"),
    uniqueIndex("uq_immunization_records_voids")
      .on(t.voidsId)
      .where(sql`voids_id is not null`),
    index("idx_immunization_records_employee").on(t.orgId, t.employeeId, t.recordedAt),
    index("idx_immunization_records_company").on(t.orgId, t.companyId),
    check(
      "ck_immunization_records_kind",
      sql`(${t.kind} = 'dose' and ${t.doseLabel} in (${DOSE_LABELS_SQL})
          and ${t.administeredOn} is not null
          and ${t.evidenceType} in ('card_presented','applied_by_company','declared')
          and ${t.notAdministeredReason} is null and ${t.voidsId} is null and ${t.voidReason} is null)
        or (${t.kind} = 'not_administered'
          and ${t.notAdministeredReason} in ('declined','medical_reason')
          and ${t.doseLabel} is null and ${t.administeredOn} is null and ${t.evidenceType} is null
          and ${t.voidsId} is null and ${t.voidReason} is null)
        or (${t.kind} = 'voided' and ${t.voidsId} is not null
          and char_length(btrim(${t.voidReason})) between 10 and 500
          and ${t.voidReason} !~* ${cidPattern} and ${t.voidReason} !~ ${cpfPattern}
          and ${t.doseLabel} is null and ${t.administeredOn} is null and ${t.evidenceType} is null
          and ${t.notAdministeredReason} is null)`,
    ),
    check(
      "ck_immunization_records_vaccine",
      sql`char_length(btrim(${t.vaccineName})) between 2 and 200 and ${t.vaccineName} !~ ${cpfPattern}`,
    ),
    pgPolicy("immunization_records_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("immunization_records_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Dado de saúde: conta com escopo só de Segurança na empresa não lê (área de saúde).
    pgPolicy("immunization_records_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorModuleScope(t.companyId, sql`'medicine'`),
      withCheck: actorModuleScope(t.companyId, sql`'medicine'`),
    }),
    pgPolicy("immunization_records_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = ${actor}
        and (${staffActor(t.orgId)} or ${clinicalActor(t.orgId)})`,
    }),
  ],
).enableRLS();

export type OccupationalImmunizationRecord = InferSelectModel<
  typeof occupationalImmunizationRecords
>;
