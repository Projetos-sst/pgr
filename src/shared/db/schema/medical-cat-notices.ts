import { sql, type InferSelectModel, type SQLWrapper } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  CID_PATTERN_SOURCE,
  CPF_PATTERN_SOURCE,
} from "@/shared/domains/medicine/cat-notice";

import { appRuntimeRole } from "../roles";
import { actorCompanyScope } from "./access-scope-policy";
import { accidents } from "./accidents";
import { clinicianFor } from "./clinical-records";
import { companies } from "./companies";
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import { employeeAbsences } from "./employee-absences";
import { employees } from "./employees";
import { healthExams } from "./health-exams";
import { medicos } from "./medicos";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;
// DDL de CHECK não aceita parâmetro: padrões literais do código (mesmo texto do domínio).
const cidPattern = sql.raw(`'${CID_PATTERN_SOURCE}'`);
const cpfPattern = sql.raw(`'${CPF_PATTERN_SOURCE}'`);

/** Ator da sessão é da equipe do escritório (owner/collaborator). */
const staffActor = (orgId: SQLWrapper) =>
  sql`exists (select 1 from public.org_memberships om where om.org_id = ${orgId}
    and om.user_id = ${actor} and om.role in ('owner','collaborator','org:admin','org:member'))`;

const safeText = (col: SQLWrapper) =>
  sql`(${col} is null or (${col} !~* ${cidPattern} and ${col} !~ ${cpfPattern}))`;

/**
 * Indicação de CAT pelo médico (NOB-110, F6b, lacuna 10; NR-7 7.5.19.5 a–c e 7.5.19.6). Ato
 * explícito do examinador do exame ligado ou do coordenador do PCMSO em vigor (D10.1), com
 * identidade verificada; nunca inferida. NÃO emite a CAT, não gera S-2210 e não transmite nada.
 * Conteúdo mínimo (D10.2, R7): trabalhador, data do evento, natureza e as indicações de
 * afastamento e de encaminhamento ao INSS; sem CID e sem diagnóstico (CHECK na nota). Exame e
 * afastamento opcionais, da mesma empresa (FK composta com a empresa). Só inclusão; guarda com o
 * trabalhador e a empresa (FKs `RESTRICT`). Visível à equipe com Medicina na empresa (D10.3).
 */
export const medicalCatNotices = pgTable(
  "medical_cat_notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    healthExamId: uuid("health_exam_id"),
    absenceId: uuid("absence_id"),
    nature: text("nature").$type<"occupational_disease" | "work_accident">().notNull(),
    eventOn: date("event_on").notNull(),
    leaveRecommended: boolean("leave_recommended").notNull(),
    socialSecurityReferralRecommended: boolean(
      "social_security_referral_recommended",
    ).notNull(),
    note: text("note"),
    authoredByMedicoId: uuid("authored_by_medico_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_medical_cat_notices_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_medical_cat_notices_employee",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_medical_cat_notices_exam",
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_medical_cat_notices_absence",
      columns: [t.absenceId, t.orgId, t.companyId],
      foreignColumns: [
        employeeAbsences.id,
        employeeAbsences.orgId,
        employeeAbsences.companyId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_medical_cat_notices_medico",
      columns: [t.authoredByMedicoId, t.orgId],
      foreignColumns: [medicos.id, medicos.orgId],
    }).onDelete("restrict"),
    unique("uq_medical_cat_notices_identity").on(t.id, t.orgId, t.companyId),
    index("idx_medical_cat_notices_employee").on(t.orgId, t.employeeId, t.createdAt),
    index("idx_medical_cat_notices_company").on(t.orgId, t.companyId, t.createdAt),
    check(
      "ck_medical_cat_notices_nature",
      sql`${t.nature} in ('occupational_disease','work_accident')`,
    ),
    check(
      "ck_medical_cat_notices_note",
      sql`${t.note} is null or (char_length(btrim(${t.note})) between 1 and 1000 and ${safeText(t.note)})`,
    ),
    pgPolicy("medical_cat_notices_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("medical_cat_notices_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("medical_cat_notices_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    // D10.1: com exame, o clínico do exame (examinador ou coordenador em vigor da empresa do
    // exame); sem exame, o coordenador em vigor da empresa. Sempre o médico da conta da sessão.
    pgPolicy("medical_cat_notices_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and (
        (${t.healthExamId} is not null and ${clinicianFor(t.orgId, t.healthExamId, t.authoredByMedicoId)})
        or (${t.healthExamId} is null and exists (select 1 from public.pcmso_coordinator_assignments a
          where a.org_id = ${t.orgId} and a.company_id = ${t.companyId} and a.medico_id = ${t.authoredByMedicoId}
            and ${coordinatorAssignmentInForceToday("a")}
            and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))))`,
    }),
  ],
).enableRLS();

export type MedicalCatNotice = InferSelectModel<typeof medicalCatNotices>;

/**
 * Desfecho da indicação pela organização (só inclusão, um por indicação): `cat_registered` (com o
 * acidente do módulo de Incidentes, mesma empresa e mesmo trabalhador: gatilho), `not_issued`
 * (motivo obrigatório) ou `cancelled` (só o autor). Equipe do escritório registra os dois
 * primeiros, nunca o próprio médico autor (o desfecho é da organização). Sem dado clínico.
 */
export const medicalCatNoticeEvents = pgTable(
  "medical_cat_notice_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    noticeId: uuid("notice_id").notNull(),
    kind: text("kind").$type<"cat_registered" | "not_issued" | "cancelled">().notNull(),
    accidentId: uuid("accident_id"),
    note: text("note"),
    actorUserId: text("actor_user_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_medical_cat_notice_events_notice",
      columns: [t.noticeId, t.orgId, t.companyId],
      foreignColumns: [
        medicalCatNotices.id,
        medicalCatNotices.orgId,
        medicalCatNotices.companyId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_medical_cat_notice_events_accident",
      columns: [t.accidentId, t.orgId],
      foreignColumns: [accidents.id, accidents.orgId],
    }).onDelete("restrict"),
    uniqueIndex("uq_medical_cat_notice_events_notice").on(t.orgId, t.noticeId),
    check(
      "ck_medical_cat_notice_events_kind",
      sql`${t.kind} in ('cat_registered','not_issued','cancelled')`,
    ),
    check(
      "ck_medical_cat_notice_events_accident",
      sql`(${t.kind} = 'cat_registered') = (${t.accidentId} is not null)`,
    ),
    check(
      "ck_medical_cat_notice_events_note",
      sql`(${t.note} is null or (char_length(btrim(${t.note})) between 10 and 1000 and ${safeText(t.note)}))
        and (${t.kind} <> 'not_issued' or ${t.note} is not null)`,
    ),
    pgPolicy("medical_cat_notice_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("medical_cat_notice_events_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("medical_cat_notice_events_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("medical_cat_notice_events_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.actorUserId} = ${actor} and (
        (${t.kind} in ('cat_registered','not_issued') and ${staffActor(t.orgId)}
          and not exists (select 1 from public.medical_cat_notices n
            where n.id = ${t.noticeId} and n.org_id = ${t.orgId} and n.created_by = ${actor}))
        or (${t.kind} = 'cancelled' and exists (select 1 from public.medical_cat_notices n
          where n.id = ${t.noticeId} and n.org_id = ${t.orgId} and n.created_by = ${actor})))`,
    }),
  ],
).enableRLS();

export type MedicalCatNoticeEvent = InferSelectModel<typeof medicalCatNoticeEvents>;
