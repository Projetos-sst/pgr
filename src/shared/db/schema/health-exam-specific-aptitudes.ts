import { sql, type InferSelectModel } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { healthExams } from "./health-exams";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

/**
 * Aptidão para atividade específica por exame (NOB-110; NR-7 7.5.19.2; NR-35 35.4.4.1; NR-33
 * 33.5.19.2; NR-7 Anexo V 5.1.1). Avaliação clínica do médico EXAMINADOR do exame, registrada pela
 * conta vinculada a ele com identidade verificada — o mesmo modelo de autoridade da confirmação de
 * apto/inapto (`aso_examiner_conclusions`). Owner, equipe e outros médicos não gravam (RLS + gatilho
 * `health_exam_specific_aptitudes_examiner_guard`, 42501). `notes` é observação sem diagnóstico e
 * nunca vai para o ASO. Uma linha por atividade e exame; mudar depois do ASO assinado o desatualiza
 * (o documento assinado não é reescrito). `recorded_by` e `recorded_at` são fixados pelo gatilho
 * (conta da sessão e hora do banco); cada mudança fica em `health_exam_specific_aptitude_events`.
 */
export const healthExamSpecificAptitudes = pgTable(
  "health_exam_specific_aptitudes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    activityCode: text("activity_code").notNull(),
    result: text("result").$type<"fit" | "unfit">().notNull(),
    notes: text("notes"),
    recordedBy: text("recorded_by").notNull(),
    // Proveniência: sem FK, como `aso_examiner_conclusions.examiner_medico_id`.
    recordedByMedicoId: uuid("recorded_by_medico_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => {
    // O ator é o médico examinador do exame (conta vinculada, identidade verificada).
    const examinerOfExam = sql`exists (select 1 from public.health_exams h
      where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.company_id = ${t.companyId}
        and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id)))`;
    const writtenByExaminer = sql`${t.recordedBy} = ${actor} and exists (select 1 from public.health_exams h
      where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.company_id = ${t.companyId}
        and h.doctor_id = ${t.recordedByMedicoId}
        and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id)))`;
    return [
      foreignKey({
        name: "fk_health_exam_specific_aptitudes_exam",
        columns: [t.healthExamId, t.orgId, t.companyId],
        foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
      }).onDelete("restrict"),
      unique("uq_health_exam_specific_aptitudes").on(
        t.orgId,
        t.healthExamId,
        t.activityCode,
      ),
      index("idx_health_exam_specific_aptitudes_exam").on(t.orgId, t.healthExamId),
      check(
        "ck_health_exam_specific_aptitudes_code",
        sql`${t.activityCode} in ('height_work','confined_space','ionizing_radiation')`,
      ),
      check(
        "ck_health_exam_specific_aptitudes_result",
        sql`${t.result} in ('fit','unfit')`,
      ),
      check(
        "ck_health_exam_specific_aptitudes_notes",
        sql`${t.notes} is null or char_length(${t.notes}) <= 500`,
      ),
      pgPolicy("health_exam_specific_aptitudes_isolation", {
        for: "all",
        to: appRuntimeRole,
        using: tenantScope,
        withCheck: tenantScope,
      }),
      pgPolicy("health_exam_specific_aptitudes_module_access", {
        as: "restrictive",
        for: "all",
        to: appRuntimeRole,
        using: companyModuleScope(t.orgId, t.companyId, "medicine"),
        withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
      }),
      pgPolicy("health_exam_specific_aptitudes_insert", {
        as: "restrictive",
        for: "insert",
        to: appRuntimeRole,
        withCheck: writtenByExaminer,
      }),
      pgPolicy("health_exam_specific_aptitudes_update", {
        as: "restrictive",
        for: "update",
        to: appRuntimeRole,
        using: examinerOfExam,
        withCheck: writtenByExaminer,
      }),
      pgPolicy("health_exam_specific_aptitudes_delete", {
        as: "restrictive",
        for: "delete",
        to: appRuntimeRole,
        using: examinerOfExam,
      }),
    ];
  },
).enableRLS();

export type HealthExamSpecificAptitude = InferSelectModel<
  typeof healthExamSpecificAptitudes
>;

/**
 * Histórico das aptidões específicas (NOB-110), só inclusão: cada registro, mudança e retirada
 * (antes → depois, médico, conta e hora) e cada troca de examinador de um exame que já tinha
 * aptidões (`examiner_changed`: as registradas antes dela deixam de contar, mesmo que o examinador
 * volte a ser o anterior). Escrito só pelos gatilhos (SECURITY DEFINER); o app_runtime só lê.
 */
export const healthExamSpecificAptitudeEvents = pgTable(
  "health_exam_specific_aptitude_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    /** Nulo em `examiner_changed`. */
    activityCode: text("activity_code"),
    kind: text("kind")
      .$type<"recorded" | "changed" | "withdrawn" | "examiner_changed">()
      .notNull(),
    resultBefore: text("result_before"),
    resultAfter: text("result_after"),
    notesBefore: text("notes_before"),
    notesAfter: text("notes_after"),
    medicoBefore: uuid("medico_before"),
    medicoAfter: uuid("medico_after"),
    actor: text("actor"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_health_exam_specific_aptitude_events_exam",
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }).onDelete("restrict"),
    index("idx_health_exam_specific_aptitude_events_exam").on(
      t.orgId,
      t.healthExamId,
      t.occurredAt,
    ),
    check(
      "ck_health_exam_specific_aptitude_events_kind",
      sql`${t.kind} in ('recorded','changed','withdrawn','examiner_changed')`,
    ),
    pgPolicy("health_exam_specific_aptitude_events_isolation", {
      for: "select",
      to: appRuntimeRole,
      using: tenantScope,
    }),
    pgPolicy("health_exam_specific_aptitude_events_module_access", {
      as: "restrictive",
      for: "select",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
  ],
).enableRLS();

export type HealthExamSpecificAptitudeEvent = InferSelectModel<
  typeof healthExamSpecificAptitudeEvents
>;
