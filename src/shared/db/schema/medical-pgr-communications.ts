import { sql, type InferSelectModel, type SQLWrapper } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { CPF_PATTERN_SOURCE } from "@/shared/domains/medicine/pgr-communication";

import { appRuntimeRole } from "../roles";
import { actorCompanyScope, actorModuleScope } from "./access-scope-policy";
import { companies } from "./companies";
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import { medicos } from "./medicos";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;
// DDL de CHECK não aceita parâmetro: o padrão é literal do código (mesmo texto do domínio).
const cpfPattern = sql.raw(`'${CPF_PATTERN_SOURCE}'`);

/** Ator da sessão é da equipe do escritório (owner/collaborator). */
const staffActor = (orgId: SQLWrapper) =>
  sql`exists (select 1 from public.org_memberships om where om.org_id = ${orgId}
    and om.user_id = ${actor} and om.role in ('owner','collaborator','org:admin','org:member'))`;

/**
 * R10 (desenho 08 §13): a comunicação é visível a quem tem o módulo de Medicina OU o de PGR da
 * empresa. `OR` explícito numa única policy restritiva (duas restritivas virariam `AND`).
 */
const medicineOrPgr = (orgId: SQLWrapper, companyId: SQLWrapper) =>
  sql`(${companyModuleScope(orgId, companyId, "medicine")} or ${companyModuleScope(orgId, companyId, "pgr")})`;

/**
 * Comunicação da Medicina ao PGR (NOB-110, F6b, lacuna 9; NR-7 7.5.5, 7.5.19.4, 7.5.19.5 d).
 * Ato do coordenador do PCMSO em vigor (conta clínica verificada, D9.1), sobre um GRUPO (GES,
 * função ou unidade; nunca trabalhador, D9.2). Sem `employee_id`, sem CID, sem resultado. O CHECK
 * recusa CPF no texto (R6). `scope_label` é a foto do nome do grupo na criação (o grupo pode ser
 * excluído depois sem apagar a comunicação). Só inclusão: a situação vem dos eventos.
 * Visível à equipe da Medicina e à do PGR (R10); criação só com o módulo de Medicina.
 */
export const medicalPgrCommunications = pgTable(
  "medical_pgr_communications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    basis: text("basis")
      .$type<
        | "inventory_inconsistency"
        | "excessive_exposure"
        | "disease_reassessment"
        | "other"
      >()
      .notNull(),
    scopeKind: text("scope_kind").$type<"ges" | "job_role" | "work_unit">().notNull(),
    gesId: uuid("ges_id"),
    jobRoleId: uuid("job_role_id"),
    workUnitId: uuid("work_unit_id"),
    scopeLabel: text("scope_label").notNull(),
    subject: text("subject").notNull(),
    description: text("description").notNull(),
    destination: text("destination").$type<"internal_pgr" | "external_pgr">().notNull(),
    authoredByMedicoId: uuid("authored_by_medico_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_medical_pgr_communications_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_medical_pgr_communications_medico",
      columns: [t.authoredByMedicoId, t.orgId],
      foreignColumns: [medicos.id, medicos.orgId],
    }).onDelete("restrict"),
    unique("uq_medical_pgr_communications_identity").on(t.id, t.orgId, t.companyId),
    index("idx_medical_pgr_communications_company").on(t.orgId, t.companyId, t.createdAt),
    check(
      "ck_medical_pgr_communications_basis",
      sql`${t.basis} in ('inventory_inconsistency','excessive_exposure','disease_reassessment','other')`,
    ),
    check(
      "ck_medical_pgr_communications_destination",
      sql`${t.destination} in ('internal_pgr','external_pgr')`,
    ),
    check(
      "ck_medical_pgr_communications_scope",
      sql`(${t.scopeKind} = 'ges' and ${t.gesId} is not null and ${t.jobRoleId} is null and ${t.workUnitId} is null)
        or (${t.scopeKind} = 'job_role' and ${t.jobRoleId} is not null and ${t.gesId} is null and ${t.workUnitId} is null)
        or (${t.scopeKind} = 'work_unit' and ${t.workUnitId} is not null and ${t.gesId} is null and ${t.jobRoleId} is null)`,
    ),
    check(
      "ck_medical_pgr_communications_text",
      sql`char_length(btrim(${t.subject})) between 5 and 200
        and char_length(btrim(${t.description})) between 20 and 4000
        and ${t.subject} !~ ${cpfPattern} and ${t.description} !~ ${cpfPattern}`,
    ),
    pgPolicy("medical_pgr_communications_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("medical_pgr_communications_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: medicineOrPgr(t.orgId, t.companyId),
      withCheck: medicineOrPgr(t.orgId, t.companyId),
    }),
    pgPolicy("medical_pgr_communications_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    // Autor = ator da sessão, conta clínica do coordenador EM VIGOR da empresa (D9.1); a empresa
    // tem Medicina; o destino "PGR no sistema" exige o módulo de PGR da empresa.
    pgPolicy("medical_pgr_communications_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor}
        and ${companyModuleScope(t.orgId, t.companyId, "medicine")}
        and (${t.destination} = 'external_pgr' or ${companyModuleScope(t.orgId, t.companyId, "pgr")})
        and exists (select 1 from public.pcmso_coordinator_assignments a
          where a.org_id = ${t.orgId} and a.company_id = ${t.companyId} and a.medico_id = ${t.authoredByMedicoId}
            and ${coordinatorAssignmentInForceToday("a")}
            and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))`,
    }),
  ],
).enableRLS();

export type MedicalPgrCommunication = InferSelectModel<typeof medicalPgrCommunications>;

/**
 * Eventos da comunicação (só inclusão). A transição é conferida pelo gatilho de guarda (mesma
 * tabela de `allowedCommunicationEvents`); quem registra, pela policy:
 * - `acknowledged`/`responded`/`closed` (PGR no sistema): equipe do escritório, empresa com PGR e
 *   conta com acesso à área de Segurança da empresa, nunca o próprio autor;
 * - `delivered_externally`/`closed` (PGR externo): equipe do escritório, empresa com Medicina;
 * - `cancelled`: só o autor da comunicação (antes de ciência, resposta ou envio: gatilho).
 * `action_plan_id` sem FK (polimórfico, conferido no app: plano com esta comunicação de origem).
 */
export const medicalPgrCommunicationEvents = pgTable(
  "medical_pgr_communication_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    communicationId: uuid("communication_id").notNull(),
    kind: text("kind")
      .$type<
        "acknowledged" | "responded" | "delivered_externally" | "closed" | "cancelled"
      >()
      .notNull(),
    note: text("note"),
    actionPlanId: uuid("action_plan_id"),
    deliveredOn: date("delivered_on"),
    actorUserId: text("actor_user_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_medical_pgr_communication_events_communication",
      columns: [t.communicationId, t.orgId, t.companyId],
      foreignColumns: [
        medicalPgrCommunications.id,
        medicalPgrCommunications.orgId,
        medicalPgrCommunications.companyId,
      ],
    }).onDelete("restrict"),
    index("idx_medical_pgr_communication_events_communication").on(
      t.orgId,
      t.communicationId,
      t.recordedAt,
    ),
    check(
      "ck_medical_pgr_communication_events_kind",
      sql`${t.kind} in ('acknowledged','responded','delivered_externally','closed','cancelled')`,
    ),
    check(
      "ck_medical_pgr_communication_events_note",
      sql`(${t.note} is null or (char_length(btrim(${t.note})) between 10 and 2000 and ${t.note} !~ ${cpfPattern}))
        and (${t.kind} not in ('responded','delivered_externally') or ${t.note} is not null)`,
    ),
    check(
      "ck_medical_pgr_communication_events_delivery",
      sql`(${t.kind} = 'delivered_externally') = (${t.deliveredOn} is not null)`,
    ),
    check(
      "ck_medical_pgr_communication_events_plan",
      sql`${t.actionPlanId} is null or ${t.kind} = 'responded'`,
    ),
    pgPolicy("medical_pgr_communication_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("medical_pgr_communication_events_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: medicineOrPgr(t.orgId, t.companyId),
      withCheck: medicineOrPgr(t.orgId, t.companyId),
    }),
    pgPolicy("medical_pgr_communication_events_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("medical_pgr_communication_events_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.actorUserId} = ${actor} and exists (
        select 1 from public.medical_pgr_communications c
        where c.id = ${t.communicationId} and c.org_id = ${t.orgId} and c.company_id = ${t.companyId}
          and (
            (${t.kind} = 'cancelled' and c.created_by = ${actor})
            or (c.destination = 'internal_pgr' and ${t.kind} in ('acknowledged','responded','closed')
              and c.created_by <> ${actor} and ${staffActor(t.orgId)} and ${companyModuleScope(t.orgId, t.companyId, "pgr")}
              and ${actorModuleScope(t.companyId, sql`'pgr'`)})
            or (c.destination = 'external_pgr' and ${t.kind} in ('delivered_externally','closed')
              and ${staffActor(t.orgId)} and ${companyModuleScope(t.orgId, t.companyId, "medicine")})
          ))`,
    }),
  ],
).enableRLS();

export type MedicalPgrCommunicationEvent = InferSelectModel<
  typeof medicalPgrCommunicationEvents
>;
