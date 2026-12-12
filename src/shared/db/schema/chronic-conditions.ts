import { sql, type InferSelectModel, type SQL, type SQLWrapper } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { companies } from "./companies";
import { employees } from "./employees";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

/**
 * Conta da sessão com acesso clínico às condições crônicas do trabalhador na empresa (NOB-143;
 * NOB-110 F2c, mínimo privilégio, 0111): a função `chronic_access_medico_ids` do banco devolve os
 * profissionais da conta (identidade verificada, `actor_clinical_medico_ids`, NOB-158) que são
 * - examinador de exame NÃO anulado do trabalhador nesta empresa realizado nos últimos
 *   `chronic_examiner_window_days()` dias (30, data de São Paulo; D4.1), ou
 * - coordenador do PCMSO da empresa com designação em vigor hoje, única (NOB-109), com o
 *   trabalhador coerente com a empresa (C-14).
 * Ler e gravar têm o mesmo escopo (D4.2). Papel no escritório (owner, colaborador) não substitui o
 * vínculo. Com `medico`, exige também que o profissional registrado na linha seja um desses.
 * Sessão sem tenant ou de outro tenant: conjunto vazio (nunca erro dentro da policy).
 */
export function chronicReaderFor(
  orgId: SQLWrapper,
  companyId: SQLWrapper,
  employeeId: SQLWrapper,
  medico?: SQLWrapper,
): SQL {
  const sameMedico = medico ? sql` and r.medico_id = ${medico}` : sql``;
  return sql`exists (select 1 from public.chronic_access_medico_ids(${orgId}, ${companyId}, ${employeeId}) r(medico_id) where true${sameMedico})`;
}

/**
 * Condições crônicas do trabalhador no prontuário segregado (NOB-143, NR-7 7.5.8 II a 1). Dado
 * de saúde sensível (LGPD art. 11): só o médico examinador (exame não anulado na janela, 0111) ou
 * o coordenador vinculado em vigor lê e grava (servidor e RLS, `chronicReaderFor`). Nunca vai ao ASO, ao PCMSO, ao relatório analítico ou a exportação.
 * - `description`: texto livre escrito pelo médico; `icd10_code` opcional, só formato;
 * - `follow_up_periodicity_months`: periodicidade de acompanhamento SUGERIDA. Só vale depois de
 *   confirmada por médico (`periodicity_confirmed_*`); mudar o valor desfaz a confirmação
 *   (trigger). O sistema não decide periodicidade nem aptidão;
 * - `company_id`: empresa do exame pelo qual a condição foi registrada (MED-07); o acesso clínico é
 *   por empresa.
 * Sem DELETE: a condição superada fica como `resolved`. Cada mudança fica nos eventos. As FKs não
 * cascateiam: funcionário ou empresa com condição registrada não são apagados (guarda).
 */
export const employeeChronicConditions = pgTable(
  "employee_chronic_conditions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    description: text("description").notNull(),
    icd10Code: text("icd10_code"),
    diagnosedOn: date("diagnosed_on"),
    status: text("status").$type<"active" | "controlled" | "resolved">().notNull(),
    notes: text("notes"),
    followUpPeriodicityMonths: integer("follow_up_periodicity_months"),
    periodicityConfirmedBy: text("periodicity_confirmed_by"),
    periodicityConfirmedByMedicoId: uuid("periodicity_confirmed_by_medico_id"),
    periodicityConfirmedAt: timestamp("periodicity_confirmed_at", { withTimezone: true }),
    // Proveniência: sem FK, para a autoria sobreviver a mudanças no cadastro do médico.
    createdByMedicoId: uuid("created_by_medico_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedByMedicoId: uuid("updated_by_medico_id").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_employee_chronic_conditions_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    // NOB-110 (auditoria M-03): FK composta por org (era só `employee_id`). Base com linha
    // legada incoerente: a 0107 cria esta FK NOT VALID e mantém a simples (ver a migration).
    foreignKey({
      name: "fk_employee_chronic_conditions_employee_org",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete("restrict"),
    // Alvo da FK composta dos eventos (constraint, criada com a tabela, antes da FK).
    unique("uq_employee_chronic_conditions_identity").on(t.id, t.orgId, t.companyId),
    index("idx_employee_chronic_conditions_employee").on(
      t.orgId,
      t.companyId,
      t.employeeId,
    ),
    check(
      "ck_employee_chronic_conditions_description",
      sql`length(btrim(${t.description})) between 1 and 500`,
    ),
    check(
      "ck_employee_chronic_conditions_icd10",
      sql`${t.icd10Code} is null or ${t.icd10Code} ~ '^[A-Z][0-9]{2}(\\.[0-9A-Z]{1,2})?$'`,
    ),
    check(
      "ck_employee_chronic_conditions_status",
      sql`${t.status} in ('active','controlled','resolved')`,
    ),
    check(
      "ck_employee_chronic_conditions_notes",
      sql`${t.notes} is null or length(${t.notes}) <= 5000`,
    ),
    check(
      "ck_employee_chronic_conditions_periodicity",
      sql`${t.followUpPeriodicityMonths} is null or ${t.followUpPeriodicityMonths} between 1 and 60`,
    ),
    check(
      "ck_employee_chronic_conditions_confirmation",
      sql`(${t.periodicityConfirmedBy} is null) = (${t.periodicityConfirmedAt} is null) and (${t.periodicityConfirmedBy} is null) = (${t.periodicityConfirmedByMedicoId} is null) and (${t.periodicityConfirmedBy} is null or ${t.followUpPeriodicityMonths} is not null)`,
    ),
    pgPolicy("employee_chronic_conditions_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("employee_chronic_conditions_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("employee_chronic_conditions_clinician", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: chronicReaderFor(t.orgId, t.companyId, t.employeeId),
      withCheck: chronicReaderFor(t.orgId, t.companyId, t.employeeId),
    }),
    // Inclusão em nome da conta e do profissional dela; a confirmação é um ato separado.
    pgPolicy("employee_chronic_conditions_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${t.updatedBy} = ${actor} and ${t.periodicityConfirmedBy} is null and ${t.createdByMedicoId} = ${t.updatedByMedicoId} and ${chronicReaderFor(t.orgId, t.companyId, t.employeeId, t.createdByMedicoId)}`,
    }),
    pgPolicy("employee_chronic_conditions_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: sql`true`,
      withCheck: sql`${t.updatedBy} = ${actor} and ${chronicReaderFor(t.orgId, t.companyId, t.employeeId, t.updatedByMedicoId)}`,
    }),
  ],
).enableRLS();

export type EmployeeChronicCondition = InferSelectModel<typeof employeeChronicConditions>;

export type ChronicConditionEventKind = "created" | "updated" | "periodicity_confirmed";

/**
 * Histórico da condição crônica (só inclusão): retrato dos campos clínicos em cada mudança. Dado
 * clínico: herda o acesso da condição (subconsulta sob a RLS dela).
 */
export const employeeChronicConditionEvents = pgTable(
  "employee_chronic_condition_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id").notNull(),
    companyId: uuid("company_id").notNull(),
    conditionId: uuid("condition_id").notNull(),
    kind: text("kind").$type<ChronicConditionEventKind>().notNull(),
    snapshot: jsonb("snapshot").notNull(),
    medicoId: uuid("medico_id").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_employee_chronic_condition_events_condition",
      columns: [t.conditionId, t.orgId, t.companyId],
      foreignColumns: [
        employeeChronicConditions.id,
        employeeChronicConditions.orgId,
        employeeChronicConditions.companyId,
      ],
    }).onDelete("restrict"),
    index("idx_employee_chronic_condition_events_condition").on(
      t.orgId,
      t.conditionId,
      t.occurredAt,
    ),
    check(
      "ck_employee_chronic_condition_events_kind",
      sql`${t.kind} in ('created','updated','periodicity_confirmed')`,
    ),
    pgPolicy("employee_chronic_condition_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    // A condição visível (RLS clínica e de módulo dela) delimita o histórico.
    pgPolicy("employee_chronic_condition_events_condition_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.employee_chronic_conditions c where c.id = ${t.conditionId} and c.org_id = ${t.orgId})`,
      withCheck: sql`exists (select 1 from public.employee_chronic_conditions c where c.id = ${t.conditionId} and c.org_id = ${t.orgId})`,
    }),
    pgPolicy("employee_chronic_condition_events_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.actorUserId} = ${actor} and ${t.medicoId} in (select public.actor_clinical_medico_ids(${t.orgId}))`,
    }),
  ],
).enableRLS();

export type EmployeeChronicConditionEvent = InferSelectModel<
  typeof employeeChronicConditionEvents
>;
