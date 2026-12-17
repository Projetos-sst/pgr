import { sql, type InferSelectModel, type SQL, type SQLWrapper } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { companies } from "./companies";
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import { employees } from "./employees";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

/**
 * Conta da sessão com acesso clínico aos check-ins de fadiga do trabalhador na empresa (NOB-142):
 * profissional com identidade verificada (`actor_clinical_medico_ids`, NOB-158) que é o examinador
 * de algum exame do trabalhador realizado NESTA empresa (sem limite de tempo) ou o coordenador do
 * PCMSO da empresa com designação em vigor hoje, única (NOB-109). Era `chronicClinicianFor`; as
 * condições crônicas passaram a ter janela do examinador (NOB-110 F2c, 0111) e a fadiga mantém o
 * predicado antigo nesta fase (D4.3, decisão pendente de Carlos). SQL idêntico ao da 0105. Com
 * `medico`, exige também que o profissional registrado na linha seja o da conta.
 */
export function fatigueClinicianFor(
  orgId: SQLWrapper,
  companyId: SQLWrapper,
  employeeId: SQLWrapper,
  medico?: SQLWrapper,
): SQL {
  const sameMedico = medico ? sql` and c.medico_id = ${medico}` : sql``;
  return sql`exists (select 1 from public.actor_clinical_medico_ids(${orgId}) c(medico_id)
        where true${sameMedico}
          and (exists (select 1 from public.health_exams h
                where h.org_id = ${orgId} and h.company_id = ${companyId}
                  and h.employee_id = ${employeeId} and h.doctor_id = c.medico_id)
            or exists (select 1 from public.pcmso_coordinator_assignments a
                where a.org_id = ${orgId} and a.company_id = ${companyId} and a.medico_id = c.medico_id
                  and ${coordinatorAssignmentInForceToday("a")})))`;
}

/**
 * Conta da sessão é a do coordenador do PCMSO da empresa com designação em vigor hoje e única
 * (NOB-109), com identidade verificada (função central `actor_clinical_medico_ids`, NOB-158). Com
 * `medico`, exige também que o profissional registrado na linha seja o coordenador.
 */
export function fatigueCoordinatorFor(
  orgId: SQLWrapper,
  companyId: SQLWrapper,
  medico?: SQLWrapper,
): SQL {
  const sameMedico = medico ? sql` and a.medico_id = ${medico}` : sql``;
  return sql`exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = ${orgId} and a.company_id = ${companyId}${sameMedico}
          and ${coordinatorAssignmentInForceToday("a")}
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))`;
}

/**
 * Programa de fadiga da empresa (NOB-142, MED-23). Estrutura configurável pelo coordenador do
 * PCMSO: objetivo, público-alvo (empresa inteira ou lista de GES), período e o tamanho mínimo do
 * grupo para os agregados que a empresa vê. Sem critério clínico: o sistema não calcula escore,
 * limiar nem classificação de fadiga, e não usa escala validada sem a escolha do médico (pendência
 * M5). Um programa por empresa; desligar (`enabled = false`) encerra novos check-ins e mantém o
 * histórico. Sem DELETE para o `app_runtime`.
 */
export const fatiguePrograms = pgTable(
  "fatigue_programs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    objective: text("objective").notNull(),
    scope: text("scope").$type<"company" | "ges">().notNull(),
    targetGesIds: uuid("target_ges_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end"),
    minGroupSize: integer("min_group_size").notNull().default(5),
    // Coordenador responsável (proveniência: sem FK, para sobreviver a mudanças no cadastro).
    responsibleMedicoId: uuid("responsible_medico_id").notNull(),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_fatigue_programs_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    unique("uq_fatigue_programs_company").on(t.orgId, t.companyId),
    // Alvo das FKs compostas das versões e dos check-ins.
    unique("uq_fatigue_programs_identity").on(t.id, t.orgId, t.companyId),
    check(
      "ck_fatigue_programs_objective",
      sql`length(btrim(${t.objective})) between 1 and 2000`,
    ),
    check(
      "ck_fatigue_programs_scope",
      sql`(${t.scope} = 'company' and cardinality(${t.targetGesIds}) = 0) or (${t.scope} = 'ges' and cardinality(${t.targetGesIds}) between 1 and 200)`,
    ),
    check(
      "ck_fatigue_programs_period",
      sql`${t.periodEnd} is null or ${t.periodEnd} >= ${t.periodStart}`,
    ),
    // Grupo mínimo dos agregados: nunca abaixo de 3 (padrão 5).
    check("ck_fatigue_programs_min_group", sql`${t.minGroupSize} between 3 and 1000`),
    pgPolicy("fatigue_programs_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("fatigue_programs_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Só o coordenador em vigor, verificado, em nome dele; o escritório só lê.
    pgPolicy("fatigue_programs_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${t.updatedBy} = ${actor} and ${fatigueCoordinatorFor(t.orgId, t.companyId, t.responsibleMedicoId)}`,
    }),
    pgPolicy("fatigue_programs_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: fatigueCoordinatorFor(t.orgId, t.companyId),
      withCheck: sql`${t.updatedBy} = ${actor} and ${fatigueCoordinatorFor(t.orgId, t.companyId, t.responsibleMedicoId)}`,
    }),
  ],
).enableRLS();

export type FatigueProgram = InferSelectModel<typeof fatiguePrograms>;

/**
 * Versão do questionário do programa (NOB-142). Escrita pelo coordenador; nasce rascunho e,
 * publicada, é imutável (policy + gatilho). Os check-ins referenciam a versão. Só rascunho é
 * excluído; no máximo um rascunho por programa.
 */
export const fatigueQuestionnaireVersions = pgTable(
  "fatigue_questionnaire_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    programId: uuid("program_id").notNull(),
    version: integer("version").notNull(),
    status: text("status").$type<"draft" | "published">().notNull().default("draft"),
    createdByMedicoId: uuid("created_by_medico_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    publishedByMedicoId: uuid("published_by_medico_id"),
    publishedBy: text("published_by"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "fk_fatigue_questionnaire_versions_program",
      columns: [t.programId, t.orgId, t.companyId],
      foreignColumns: [
        fatiguePrograms.id,
        fatiguePrograms.orgId,
        fatiguePrograms.companyId,
      ],
    }).onDelete("cascade"),
    unique("uq_fatigue_questionnaire_versions_number").on(
      t.orgId,
      t.programId,
      t.version,
    ),
    unique("uq_fatigue_questionnaire_versions_identity").on(t.id, t.orgId),
    unique("uq_fatigue_questionnaire_versions_program").on(t.id, t.orgId, t.programId),
    uniqueIndex("uq_fatigue_questionnaire_versions_one_draft")
      .on(t.orgId, t.programId)
      .where(sql`${t.status} = 'draft'`),
    check("ck_fatigue_questionnaire_versions_number", sql`${t.version} > 0`),
    check(
      "ck_fatigue_questionnaire_versions_status",
      sql`${t.status} in ('draft','published')`,
    ),
    check(
      "ck_fatigue_questionnaire_versions_published",
      sql`(${t.status} = 'published') = (${t.publishedAt} is not null and ${t.publishedBy} is not null and ${t.publishedByMedicoId} is not null)`,
    ),
    pgPolicy("fatigue_questionnaire_versions_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("fatigue_questionnaire_versions_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("fatigue_questionnaire_versions_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${t.status} = 'draft' and ${fatigueCoordinatorFor(t.orgId, t.companyId, t.createdByMedicoId)}`,
    }),
    // Só rascunho muda (publicação), em nome do coordenador da sessão.
    pgPolicy("fatigue_questionnaire_versions_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: sql`${t.status} = 'draft' and ${fatigueCoordinatorFor(t.orgId, t.companyId)}`,
      withCheck: sql`${t.publishedBy} = ${actor} and ${fatigueCoordinatorFor(t.orgId, t.companyId, t.publishedByMedicoId)}`,
    }),
    pgPolicy("fatigue_questionnaire_versions_delete", {
      as: "restrictive",
      for: "delete",
      to: appRuntimeRole,
      using: sql`${t.status} = 'draft' and ${fatigueCoordinatorFor(t.orgId, t.companyId)}`,
    }),
  ],
).enableRLS();

export type FatigueQuestionnaireVersion = InferSelectModel<
  typeof fatigueQuestionnaireVersions
>;

/** Rascunho visível, em nome do coordenador em vigor (escrita das perguntas). */
const draftOfCoordinator = (orgId: SQLWrapper, versionId: SQLWrapper) =>
  sql`exists (select 1 from public.fatigue_questionnaire_versions v
        where v.id = ${versionId} and v.org_id = ${orgId} and v.status = 'draft'
          and ${fatigueCoordinatorFor(sql`v.org_id`, sql`v.company_id`)})`;

/**
 * Pergunta da versão (NOB-142): texto em pt-BR do coordenador e nota de fonte opcional (por
 * exemplo, instrumento e licença, se o médico adotar um). Nenhuma pergunta vem pronta do sistema.
 * Só muda enquanto a versão é rascunho.
 */
export const fatigueQuestions = pgTable(
  "fatigue_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").notNull(),
    position: integer("position").notNull(),
    kind: text("kind").$type<"scale_0_10" | "yes_no" | "hours" | "free_text">().notNull(),
    text: text("text").notNull(),
    sourceNote: text("source_note"),
  },
  (t) => [
    foreignKey({
      name: "fk_fatigue_questions_version",
      columns: [t.versionId, t.orgId],
      foreignColumns: [
        fatigueQuestionnaireVersions.id,
        fatigueQuestionnaireVersions.orgId,
      ],
    }).onDelete("cascade"),
    unique("uq_fatigue_questions_position").on(t.orgId, t.versionId, t.position),
    unique("uq_fatigue_questions_identity").on(t.id, t.orgId),
    check("ck_fatigue_questions_position", sql`${t.position} between 1 and 50`),
    check(
      "ck_fatigue_questions_kind",
      sql`${t.kind} in ('scale_0_10','yes_no','hours','free_text')`,
    ),
    check("ck_fatigue_questions_text", sql`length(btrim(${t.text})) between 1 and 500`),
    check(
      "ck_fatigue_questions_source_note",
      sql`${t.sourceNote} is null or length(btrim(${t.sourceNote})) between 1 and 500`,
    ),
    pgPolicy("fatigue_questions_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    // A versão visível (RLS de módulo dela) delimita as perguntas.
    pgPolicy("fatigue_questions_version_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.fatigue_questionnaire_versions v where v.id = ${t.versionId} and v.org_id = ${t.orgId})`,
      withCheck: sql`exists (select 1 from public.fatigue_questionnaire_versions v where v.id = ${t.versionId} and v.org_id = ${t.orgId})`,
    }),
    pgPolicy("fatigue_questions_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: draftOfCoordinator(t.orgId, t.versionId),
    }),
    pgPolicy("fatigue_questions_delete", {
      as: "restrictive",
      for: "delete",
      to: appRuntimeRole,
      using: draftOfCoordinator(t.orgId, t.versionId),
    }),
  ],
).enableRLS();

export type FatigueQuestion = InferSelectModel<typeof fatigueQuestions>;

/**
 * Check-in de sono e jornada (NOB-142). Dado de saúde individual (LGPD art. 11): só o médico
 * examinador de algum exame do trabalhador na empresa ou o coordenador em vigor, com identidade
 * verificada, lê e grava (`fatigueClinicianFor`, sem a janela das condições crônicas, D4.3). O escritório
 * vê só agregados de mês fechado com grupo mínimo (função `fatigue_program_aggregate_cells`). Nunca
 * vai ao ASO, ao PCMSO, a exportação ou a IA.
 * - `channel`: `health_team` (registro pela equipe de saúde). `worker_portal` fica recusado
 *   (CHECK + gatilho) até existir o portal do trabalhador (NOB-122/123);
 * - `ges_id`: GES do trabalhador no momento do check-in, fixado pelo gatilho (grupo dos agregados);
 * - só inclusão: correção é uma nova linha com `supersedes_id`; a substituída sai dos agregados do
 *   mês se a correção entrar no prazo de registro;
 * - `recorded_at`: hora real do registro, gravada pelo gatilho (`now()`); congela os meses fechados.
 */
export const fatigueCheckins = pgTable(
  "fatigue_checkins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    programId: uuid("program_id").notNull(),
    versionId: uuid("version_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    gesId: uuid("ges_id"),
    checkinDate: date("checkin_date").notNull(),
    channel: text("channel")
      .$type<"health_team" | "worker_portal">()
      .notNull()
      .default("health_team"),
    supersedesId: uuid("supersedes_id"),
    // Proveniência: sem FK, para a autoria sobreviver a mudanças no cadastro do médico.
    recordedByMedicoId: uuid("recorded_by_medico_id").notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_fatigue_checkins_program",
      columns: [t.programId, t.orgId, t.companyId],
      foreignColumns: [
        fatiguePrograms.id,
        fatiguePrograms.orgId,
        fatiguePrograms.companyId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_fatigue_checkins_version",
      columns: [t.versionId, t.orgId, t.programId],
      foreignColumns: [
        fatigueQuestionnaireVersions.id,
        fatigueQuestionnaireVersions.orgId,
        fatigueQuestionnaireVersions.programId,
      ],
    }).onDelete("restrict"),
    // NOB-110 (auditoria M-03): FK composta por org (era só `employee_id`).
    foreignKey({
      name: "fk_fatigue_checkins_employee_org",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_fatigue_checkins_supersedes",
      columns: [t.supersedesId, t.orgId],
      foreignColumns: [t.id, t.orgId],
    }).onDelete("restrict"),
    unique("uq_fatigue_checkins_identity").on(t.id, t.orgId),
    // Uma correção por check-in: a cadeia é linear.
    uniqueIndex("uq_fatigue_checkins_supersedes")
      .on(t.orgId, t.supersedesId)
      .where(sql`${t.supersedesId} is not null`),
    index("idx_fatigue_checkins_program").on(t.orgId, t.programId, t.versionId),
    index("idx_fatigue_checkins_employee").on(t.orgId, t.companyId, t.employeeId),
    check(
      "ck_fatigue_checkins_channel",
      sql`${t.channel} in ('health_team','worker_portal')`,
    ),
    // Portal do trabalhador indisponível (NOB-122/123): remover junto com a entrega do portal.
    check(
      "ck_fatigue_checkins_worker_portal_disabled",
      sql`${t.channel} <> 'worker_portal'`,
    ),
    check(
      "ck_fatigue_checkins_supersedes",
      sql`${t.supersedesId} is null or ${t.supersedesId} <> ${t.id}`,
    ),
    pgPolicy("fatigue_checkins_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("fatigue_checkins_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("fatigue_checkins_clinician", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: fatigueClinicianFor(t.orgId, t.companyId, t.employeeId),
      withCheck: fatigueClinicianFor(t.orgId, t.companyId, t.employeeId),
    }),
    pgPolicy("fatigue_checkins_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = ${actor} and ${fatigueClinicianFor(t.orgId, t.companyId, t.employeeId, t.recordedByMedicoId)}`,
    }),
  ],
).enableRLS();

export type FatigueCheckin = InferSelectModel<typeof fatigueCheckins>;

/**
 * Respostas do check-in (NOB-142): uma por pergunta da versão do check-in. Valor numérico para
 * `scale_0_10` (inteiro 0–10) e `hours` (0–24), booleano para `yes_no`, texto para `free_text`
 * (nunca agregado). Herdam o acesso clínico do check-in; só nascem na mesma transação do check-in,
 * pela conta que o registrou.
 */
export const fatigueCheckinAnswers = pgTable(
  "fatigue_checkin_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    checkinId: uuid("checkin_id").notNull(),
    questionId: uuid("question_id").notNull(),
    valueNumber: numeric("value_number", { precision: 5, scale: 2, mode: "number" }),
    valueBool: boolean("value_bool"),
    valueText: text("value_text"),
  },
  (t) => [
    foreignKey({
      name: "fk_fatigue_checkin_answers_checkin",
      columns: [t.checkinId, t.orgId],
      foreignColumns: [fatigueCheckins.id, fatigueCheckins.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_fatigue_checkin_answers_question",
      columns: [t.questionId, t.orgId],
      foreignColumns: [fatigueQuestions.id, fatigueQuestions.orgId],
    }).onDelete("restrict"),
    unique("uq_fatigue_checkin_answers_question").on(t.orgId, t.checkinId, t.questionId),
    check(
      "ck_fatigue_checkin_answers_one_value",
      sql`num_nonnulls(${t.valueNumber}, ${t.valueBool}, ${t.valueText}) = 1`,
    ),
    check(
      "ck_fatigue_checkin_answers_number",
      sql`${t.valueNumber} is null or ${t.valueNumber} between 0 and 24`,
    ),
    check(
      "ck_fatigue_checkin_answers_text",
      sql`${t.valueText} is null or length(btrim(${t.valueText})) between 1 and 2000`,
    ),
    pgPolicy("fatigue_checkin_answers_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    // O check-in visível (RLS clínica e de módulo dele) delimita as respostas.
    pgPolicy("fatigue_checkin_answers_checkin_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.fatigue_checkins c where c.id = ${t.checkinId} and c.org_id = ${t.orgId})`,
      withCheck: sql`exists (select 1 from public.fatigue_checkins c where c.id = ${t.checkinId} and c.org_id = ${t.orgId})`,
    }),
    pgPolicy("fatigue_checkin_answers_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`exists (select 1 from public.fatigue_checkins c where c.id = ${t.checkinId} and c.org_id = ${t.orgId} and c.recorded_by = ${actor} and c.recorded_at = now())`,
    }),
  ],
).enableRLS();

export type FatigueCheckinAnswer = InferSelectModel<typeof fatigueCheckinAnswers>;

/** Conta da sessão é equipe do escritório (owner ou colaborador) do tenant. */
const officeStaffActor = sql`exists (select 1 from public.org_memberships m
        where m.org_id = current_setting('app.current_org', true)
          and m.user_id = current_setting('app.current_actor', true)
          and m.role in ('owner','org:admin','collaborator','org:member'))`;

/**
 * Agregado publicado de um mês fechado (NOB-110, auditoria C-05). Instantâneo imutável gravado na
 * primeira leitura do mês pelo escritório (função `fatigue_program_aggregate_cells`, SECURITY
 * DEFINER): janela efetiva (`window_start`/`window_end`), prazo de registro, grupo mínimo, versão
 * das regras de supressão, a coorte (quantos trabalhadores e um resumo criptográfico dos check-ins
 * que entraram, sem identidade) e as células já suprimidas. Toda leitura posterior do mês devolve
 * o instantâneo, nunca o recálculo. Depois de publicado, o banco recusa mudança retroativa: janela
 * do mês (período do programa), check-in novo ou correção com data na janela, e o próprio
 * instantâneo (sem UPDATE). Nova publicação do mesmo mês = nova versão (só com outra versão das
 * regras, sobre a mesma janela, o mesmo grupo mínimo e a mesma coorte). O `app_runtime` só lê as
 * colunas sem a coorte; não grava (a publicação é da função).
 */
export const fatigueAggregatePublications = pgTable(
  "fatigue_aggregate_publications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    programId: uuid("program_id").notNull(),
    /** Primeiro dia do mês publicado. */
    month: date("month").notNull(),
    version: integer("version").notNull(),
    rulesVersion: integer("rules_version").notNull(),
    windowStart: date("window_start").notNull(),
    windowEnd: date("window_end").notNull(),
    deadline: timestamp("deadline", { withTimezone: true }).notNull(),
    minGroupSize: integer("min_group_size").notNull(),
    // Coorte (sem identidade; fora do GRANT do app_runtime).
    cohortSize: integer("cohort_size").notNull(),
    cohortDigest: text("cohort_digest").notNull(),
    cells: jsonb("cells").notNull(),
    publishedBy: text("published_by").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_fatigue_aggregate_publications_program",
      columns: [t.programId, t.orgId, t.companyId],
      foreignColumns: [
        fatiguePrograms.id,
        fatiguePrograms.orgId,
        fatiguePrograms.companyId,
      ],
    }).onDelete("cascade"),
    unique("uq_fatigue_aggregate_publications_version").on(
      t.orgId,
      t.programId,
      t.month,
      t.version,
    ),
    check("ck_fatigue_aggregate_publications_version", sql`${t.version} > 0`),
    check(
      "ck_fatigue_aggregate_publications_month",
      sql`${t.month} = date_trunc('month', ${t.month})::date`,
    ),
    check(
      "ck_fatigue_aggregate_publications_window",
      sql`${t.windowStart} >= ${t.month} and ${t.windowEnd} >= ${t.windowStart} and ${t.windowEnd} < (${t.month} + interval '1 month')::date`,
    ),
    check(
      "ck_fatigue_aggregate_publications_min_group",
      sql`${t.minGroupSize} between 3 and 1000`,
    ),
    pgPolicy("fatigue_aggregate_publications_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("fatigue_aggregate_publications_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Só a equipe do escritório lê (cliente: nada), como a função dos agregados.
    pgPolicy("fatigue_aggregate_publications_office_read", {
      as: "restrictive",
      for: "select",
      to: appRuntimeRole,
      using: officeStaffActor,
    }),
  ],
).enableRLS();

export type FatigueAggregatePublication = InferSelectModel<
  typeof fatigueAggregatePublications
>;
