import {
  pgTable,
  pgEnum,
  text,
  uuid,
  date,
  timestamp,
  index,
  pgPolicy,
  foreignKey,
  unique,
  check,
} from "drizzle-orm/pg-core";
import { sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";

import { appRuntimeRole } from "../roles";
import { orgs } from "./orgs";
import { companies } from "./companies";
import { employees } from "./employees";
import { medicos } from "./medicos";
import { companyModuleScope } from "./module-policy";

export const examType = pgEnum("exam_type", [
  "admissional",
  "periodic",
  "change_of_function",
  "return_to_work",
  "dismissal",
]);

export const examAptitude = pgEnum("exam_aptitude", [
  "fit",
  "fit_with_restrictions",
  "unfit",
]);

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;

/**
 * Exames ocupacionais / ASO por funcionário (Gestão de Saúde Ocupacional). A
 * validade (vigente/a vencer/vencido) é DERIVADA na leitura a partir de
 * `valid_until` (nullable — ex.: demissional pode não ter validade). `doctor_id`
 * usa ON DELETE NO ACTION (0081; antes SET NULL): excluir o médico examinador não pode
 * apagar em silêncio quem examinou — a exclusão é recusada (IN_USE) e o cadastro é inativado.
 * `company_id` (NOB-152, MED-07) é a empresa onde o exame foi realizado:
 * - `registered`: gravada pelo servidor na criação, a partir do vínculo do funcionário;
 * - `confirmed`: exame antigo cuja origem o responsável confirmou, com justificativa e autoria;
 * - nula: exame anterior ao controle, com origem não comprovada. Não serve ao ASO.
 * Não acompanha transferências e, uma vez registrada, não muda (trigger).
 */
export const healthExams = pgTable(
  "health_exams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    // FK `fk_health_exams_employee` (RESTRICT, 0108) declarada abaixo: o exame é prontuário (NR-7
    // 7.6.1) e não sai com o funcionário.
    employeeId: uuid("employee_id").notNull(),
    // Preenchida pelo trigger `health_exams_set_company` quando o INSERT não a informa.
    companyId: uuid("company_id"),
    companyOrigin: text("company_origin").$type<"registered" | "confirmed">(),
    companyOriginConfirmedBy: text("company_origin_confirmed_by"),
    companyOriginConfirmedAt: timestamp("company_origin_confirmed_at", {
      withTimezone: true,
    }),
    companyOriginNote: text("company_origin_note"),
    doctorId: uuid("doctor_id").references(() => medicos.id, { onDelete: "no action" }),
    examType: examType("exam_type").notNull(),
    performedAt: date("performed_at").notNull(),
    validUntil: date("valid_until"),
    aptitude: examAptitude("aptitude").notNull(),
    /**
     * Modalidade do exame clínico (NOB-110): `in_person` (presencial) ou `remote` (telemedicina).
     * Nula só em exames anteriores à 0097: nada é presumido retroativamente, e o ASO fica pendente
     * até a equipe informar. Exame remoto não gera ASO ocupacional (CFM Res. 2.323/2022 art. 6º I).
     */
    clinicalExamModality: text("clinical_exam_modality").$type<"in_person" | "remote">(),
    /**
     * Desativada (NOB-155, DT-21): as observações clínicas foram migradas pela 0067 para o
     * prontuário segregado (`health_exam_clinical_notes`), e o CHECK `ck_health_exams_notes_retired`
     * mantém a coluna vazia. Nenhum código lê nem grava; a remoção física fica para uma migration
     * posterior, quando nenhuma versão do app em uso selecionar a coluna.
     */
    notes: text("notes"),
    certificatePath: text("certificate_path"),
    /**
     * Anulação auditada (NOB-110, F2a, 0108): o exame não é apagado (prontuário, NR-7 7.6.1 e
     * 7.6.1.1); anulado, sai dos fluxos ativos e continua legível para quem já tinha acesso. Só o
     * gatilho de `health_record_lifecycle_events` grava estas colunas (tudo ou nada); o histórico
     * (anulou, reativou, quem, quando, por quê) fica nos eventos.
     */
    annulledAt: timestamp("annulled_at", { withTimezone: true }),
    annulledBy: text("annulled_by"),
    annulmentReason: text("annulment_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_health_exams_org_id").on(table.orgId),
    foreignKey({
      name: "fk_health_exams_employee",
      columns: [table.employeeId],
      foreignColumns: [employees.id],
    }).onDelete("restrict"),
    check(
      "ck_health_exams_annulment",
      sql`(${table.annulledAt} is null and ${table.annulledBy} is null and ${table.annulmentReason} is null) or (${table.annulledAt} is not null and ${table.annulledBy} is not null and char_length(btrim(${table.annulmentReason})) between 10 and 2000)`,
    ),
    index("idx_health_exams_active")
      .on(table.orgId, table.employeeId, table.performedAt)
      .where(sql`${table.annulledAt} is null`),
    unique("uq_health_exams_identity").on(table.id, table.orgId, table.companyId),
    // Alvo das FKs compostas do prontuário (NOB-155), que vale também para exame sem origem.
    unique("uq_health_exams_id_org").on(table.id, table.orgId),
    check("ck_health_exams_notes_retired", sql`${table.notes} is null`),
    check(
      "ck_health_exams_clinical_modality",
      sql`${table.clinicalExamModality} is null or ${table.clinicalExamModality} in ('in_person','remote')`,
    ),
    // RESTRICT (0108): excluir a empresa não leva o prontuário.
    foreignKey({
      name: "fk_health_exams_company",
      columns: [table.companyId, table.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    index("idx_health_exams_company_id").on(table.orgId, table.companyId),
    check(
      "ck_health_exams_company_origin",
      sql`(${table.companyId} is null and ${table.companyOrigin} is null) or (${table.companyId} is not null and ${table.companyOrigin} in ('registered','confirmed'))`,
    ),
    check(
      "ck_health_exams_company_confirmation",
      sql`(${table.companyOrigin} = 'confirmed') = (${table.companyOriginConfirmedBy} is not null and ${table.companyOriginConfirmedAt} is not null and ${table.companyOriginNote} is not null)`,
    ),
    pgPolicy("health_exams_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.employees e where e.id = ${table.employeeId} and e.org_id = ${table.orgId} and ${companyModuleScope(table.orgId, sql`e.company_id`, "medicine")})`,
      withCheck: sql`exists (select 1 from public.employees e where e.id = ${table.employeeId} and e.org_id = ${table.orgId} and ${companyModuleScope(table.orgId, sql`e.company_id`, "medicine")})`,
    }),
    index("idx_health_exams_employee_id").on(table.employeeId),
    index("idx_health_exams_doctor_id").on(table.doctorId),
    pgPolicy("health_exams_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

export type HealthExam = InferSelectModel<typeof healthExams>;
export type NewHealthExam = InferInsertModel<typeof healthExams>;
/** Exame como a aplicação lê: sem a coluna desativada `notes` (NOB-155). */
export type HealthExamRecord = Omit<HealthExam, "notes">;

/**
 * Exames complementares realizados no exame ocupacional (NOB-152, NR-7 7.5.19.1 d): código da
 * Tabela 27 do eSocial e data. Só a indicação e a data, nunca o resultado clínico. Herdam a
 * empresa do exame (FK composta), então não migram com o funcionário (MED-07).
 */
export const healthExamProcedures = pgTable(
  "health_exam_procedures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id").notNull(),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    procedureCode: text("procedure_code").notNull(),
    otherDescription: text("other_description"),
    performedAt: date("performed_at").notNull(),
    /**
     * Situação do resultado (NOB-110): `pending` mantém o ASO pendente até o resultado estar
     * disponível. Só a situação, nunca o resultado clínico. Linhas anteriores à 0097 = `available`.
     */
    resultStatus: text("result_status")
      .$type<"available" | "pending">()
      .notNull()
      .default("available"),
    /**
     * Interpretação do resultado (0101): normal ou alterado. Dado clínico (nunca no ASO, no PDF ou
     * para o perfil cliente). `null` = não informada; só com resultado disponível.
     */
    resultInterpretation: text("result_interpretation").$type<"normal" | "altered">(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // RESTRICT (0108): complementar é prontuário (NR-7 7.6.1); não sai com o exame.
    foreignKey({
      name: "fk_health_exam_procedures_exam",
      columns: [table.healthExamId, table.orgId, table.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }).onDelete("restrict"),
    unique("uq_health_exam_procedures")
      .on(
        table.orgId,
        table.healthExamId,
        table.procedureCode,
        table.performedAt,
        table.otherDescription,
      )
      .nullsNotDistinct(),
    index("idx_health_exam_procedures_exam").on(table.orgId, table.healthExamId),
    check("ck_health_exam_procedures_code", sql`${table.procedureCode} ~ '^[0-9]{4}$'`),
    check(
      "ck_health_exam_procedures_result_status",
      sql`${table.resultStatus} in ('available','pending')`,
    ),
    check(
      "ck_health_exam_procedures_result_interpretation",
      sql`${table.resultInterpretation} is null or (${table.resultInterpretation} in ('normal','altered') and ${table.resultStatus} = 'available')`,
    ),
    check(
      "ck_health_exam_procedures_other",
      sql`(${table.procedureCode} = '9999') = (${table.otherDescription} is not null)`,
    ),
    pgPolicy("health_exam_procedures_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("health_exam_procedures_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(table.orgId, table.companyId, "medicine"),
      withCheck: companyModuleScope(table.orgId, table.companyId, "medicine"),
    }),
    pgPolicy("health_exam_procedures_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${table.createdBy} = current_setting('app.current_actor', true)`,
    }),
  ],
).enableRLS();

export type HealthExamProcedure = InferSelectModel<typeof healthExamProcedures>;

const actorSetting = sql`current_setting('app.current_actor', true)`;

/**
 * Ciclo de vida do registro de saúde (NOB-110, F2a, 0108): anulação e reativação auditadas, só
 * inclusão (sem UPDATE nem DELETE para o app). No lugar da exclusão: o registro fica no prontuário
 * (NR-7 7.6.1 e 7.6.1.1; CEM art. 87 § 2º) e sai dos fluxos ativos. O gatilho
 * `health_record_lifecycle_apply` confere o estado e aplica `annulled_*` na entidade; `entity_id` é
 * polimórfico (sem FK), conferido pelo gatilho. `standalone_procedure` fica reservado para a frente
 * 1 (recibo de resultado de complementar, 0112). Anular: equipe do escritório; reativar: só o
 * administrador (D2.5, padrão conservador). Motivo sempre obrigatório (10 a 2000 caracteres).
 */
export const healthRecordLifecycleEvents = pgTable(
  "health_record_lifecycle_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id"),
    entityType: text("entity_type")
      .$type<"health_exam" | "standalone_procedure">()
      .notNull(),
    entityId: uuid("entity_id").notNull(),
    action: text("action").$type<"annulled" | "reinstated">().notNull(),
    reason: text("reason").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_health_record_lifecycle_events_entity").on(
      t.orgId,
      t.entityType,
      t.entityId,
      t.occurredAt,
    ),
    check(
      "ck_health_record_lifecycle_entity_type",
      sql`${t.entityType} in ('health_exam','standalone_procedure')`,
    ),
    check(
      "ck_health_record_lifecycle_action",
      sql`${t.action} in ('annulled','reinstated')`,
    ),
    check(
      "ck_health_record_lifecycle_reason",
      sql`char_length(btrim(${t.reason})) between 10 and 2000`,
    ),
    pgPolicy("health_record_lifecycle_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("health_record_lifecycle_events_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`${t.companyId} is null or ${companyModuleScope(t.orgId, t.companyId, "medicine")}`,
      withCheck: sql`${t.companyId} is null or ${companyModuleScope(t.orgId, t.companyId, "medicine")}`,
    }),
    pgPolicy("health_record_lifecycle_events_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.actorUserId} = ${actorSetting} and exists (select 1 from public.org_memberships om
        where om.org_id = ${t.orgId} and om.user_id = ${actorSetting}
          and ((${t.action} = 'annulled' and om.role in ('owner','collaborator','org:admin','org:member'))
            or (${t.action} = 'reinstated' and om.role in ('owner','org:admin'))))`,
    }),
  ],
).enableRLS();

export type HealthRecordLifecycleEvent = InferSelectModel<
  typeof healthRecordLifecycleEvents
>;
