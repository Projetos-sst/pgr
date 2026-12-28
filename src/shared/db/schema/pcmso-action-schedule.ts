import { sql, type InferSelectModel, type SQLWrapper } from "drizzle-orm";
import {
  boolean,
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
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { companies } from "./companies";
import { employees } from "./employees";
import { companyHealthCampaigns } from "./health-campaigns";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

/** Ator da sessão é da equipe do escritório (owner/collaborator), como em `report_events_insert`. */
const staffActor = (orgId: SQLWrapper) =>
  sql`exists (select 1 from public.org_memberships om where om.org_id = ${orgId}
    and om.user_id = ${actor} and om.role in ('owner','collaborator','org:admin','org:member'))`;

const CATEGORY_LIST = sql.raw(
  `'pcmso_elaboration','pcmso_review','occupational_exams','complementary_exams','campaign','immunization','educational','inspection','analytical_report','report_presentation','other'`,
);
const SOURCE_LIST = sql.raw(
  `'pcmso_signature','nominal_exams','on_demand_exams','health_campaign','manual','analytical_report_finalized','analytical_report_presented'`,
);

export type PcmsoActionCycleStatus = "draft" | "baselined" | "closed";

/**
 * Ciclo de 12 meses do cronograma anual de ações do PCMSO (NOB-110, F5a). Qualquer mês inicial
 * (dia 1); sem sobreposição entre ciclos da mesma empresa (gatilho). `draft → baselined → closed`;
 * a aprovação grava autor, data e o hash do retrato da linha de base. Exclusão só em rascunho.
 */
export const pcmsoActionCycles = pgTable(
  "pcmso_action_cycles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    startMonth: date("start_month").notNull(),
    endMonth: date("end_month").notNull(),
    status: text("status").$type<PcmsoActionCycleStatus>().notNull().default("draft"),
    baselinedAt: timestamp("baselined_at", { withTimezone: true }),
    baselinedBy: text("baselined_by"),
    baselineSha256: text("baseline_sha256"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedBy: text("closed_by"),
    note: text("note"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_pcmso_action_cycles_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    unique("uq_pcmso_action_cycles_start").on(t.orgId, t.companyId, t.startMonth),
    unique("uq_pcmso_action_cycles_identity").on(t.id, t.orgId, t.companyId),
    check(
      "ck_pcmso_action_cycles_months",
      sql`extract(day from ${t.startMonth}) = 1 and ${t.endMonth} = (${t.startMonth} + interval '11 months')::date`,
    ),
    check(
      "ck_pcmso_action_cycles_status",
      sql`${t.status} in ('draft','baselined','closed')`,
    ),
    check(
      "ck_pcmso_action_cycles_baselined",
      sql`(${t.status} = 'draft') = (${t.baselinedAt} is null)
        and (${t.baselinedAt} is null) = (${t.baselinedBy} is null)
        and (${t.baselinedAt} is null) = (${t.baselineSha256} is null)
        and (${t.baselineSha256} is null or ${t.baselineSha256} ~ '^[0-9a-f]{64}$')`,
    ),
    check(
      "ck_pcmso_action_cycles_closed",
      sql`(${t.status} = 'closed') = (${t.closedAt} is not null)
        and (${t.closedAt} is null) = (${t.closedBy} is null)`,
    ),
    check(
      "ck_pcmso_action_cycles_note",
      sql`${t.note} is null or char_length(${t.note}) <= 2000`,
    ),
    pgPolicy("pcmso_action_cycles_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("pcmso_action_cycles_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("pcmso_action_cycles_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${t.updatedBy} = ${actor} and ${staffActor(t.orgId)}`,
    }),
    pgPolicy("pcmso_action_cycles_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: sql`${t.status} <> 'closed'`,
      withCheck: sql`${t.updatedBy} = ${actor} and ${staffActor(t.orgId)}`,
    }),
    pgPolicy("pcmso_action_cycles_delete", {
      as: "restrictive",
      for: "delete",
      to: appRuntimeRole,
      using: sql`${t.status} = 'draft'`,
    }),
  ],
).enableRLS();

export type PcmsoActionCycle = InferSelectModel<typeof pcmsoActionCycles>;

/**
 * Linha do cronograma anual (5W1H): o quê, quem, como, onde, por quê e os meses programados
 * (programação ORIGINAL, imutável depois da aprovação: a reprogramação é evento). Categoria e fonte
 * do realizado fixas depois da criação. Sob demanda e metas nominais não têm mês na ação.
 */
export const pcmsoScheduleActions = pgTable(
  "pcmso_schedule_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    cycleId: uuid("cycle_id").notNull(),
    itemNumber: smallint("item_number").notNull(),
    category: text("category").notNull(),
    sourceKind: text("source_kind").notNull(),
    examType: text("exam_type"),
    examScope: text("exam_scope"),
    healthCampaignId: uuid("health_campaign_id"),
    what: text("what").notNull(),
    who: text("who").notNull(),
    how: text("how").notNull(),
    where: text("where").notNull(),
    why: text("why").notNull(),
    responsibleUserId: text("responsible_user_id"),
    plannedMonths: date("planned_months")
      .array()
      .notNull()
      .default(sql`'{}'::date[]`),
    addedAfterBaseline: boolean("added_after_baseline").notNull().default(false),
    notes: text("notes"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_pcmso_schedule_actions_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    // NO ACTION (= RESTRICT na exclusão direta, checado no fim do comando): não trava a cascata
    // da empresa/escritório, que remove o ciclo e as ações no mesmo comando.
    foreignKey({
      name: "fk_pcmso_schedule_actions_cycle",
      columns: [t.cycleId, t.orgId, t.companyId],
      foreignColumns: [
        pcmsoActionCycles.id,
        pcmsoActionCycles.orgId,
        pcmsoActionCycles.companyId,
      ],
    }),
    foreignKey({
      name: "fk_pcmso_schedule_actions_campaign",
      columns: [t.healthCampaignId, t.orgId, t.companyId],
      foreignColumns: [
        companyHealthCampaigns.id,
        companyHealthCampaigns.orgId,
        companyHealthCampaigns.companyId,
      ],
    }),
    unique("uq_pcmso_schedule_actions_item").on(t.cycleId, t.itemNumber),
    unique("uq_pcmso_schedule_actions_scope").on(t.id, t.orgId, t.cycleId),
    uniqueIndex("uq_pcmso_schedule_actions_campaign")
      .on(t.cycleId, t.healthCampaignId)
      .where(sql`${t.healthCampaignId} is not null`),
    index("idx_pcmso_schedule_actions_campaign").on(t.orgId, t.healthCampaignId),
    check("ck_pcmso_schedule_actions_category", sql`${t.category} in (${CATEGORY_LIST})`),
    check("ck_pcmso_schedule_actions_source", sql`${t.sourceKind} in (${SOURCE_LIST})`),
    check(
      "ck_pcmso_schedule_actions_pairing",
      sql`(${t.category} in ('pcmso_elaboration','pcmso_review') and ${t.sourceKind} = 'pcmso_signature')
        or (${t.category} = 'occupational_exams' and ${t.sourceKind} in ('nominal_exams','on_demand_exams'))
        or (${t.category} = 'complementary_exams' and ${t.sourceKind} = 'nominal_exams')
        or (${t.category} = 'campaign' and ${t.sourceKind} = 'health_campaign')
        or (${t.category} = 'immunization' and ${t.sourceKind} in ('health_campaign','manual'))
        or (${t.category} in ('educational','inspection','other') and ${t.sourceKind} = 'manual')
        or (${t.category} = 'analytical_report' and ${t.sourceKind} = 'analytical_report_finalized')
        or (${t.category} = 'report_presentation' and ${t.sourceKind} = 'analytical_report_presented')`,
    ),
    check(
      "ck_pcmso_schedule_actions_exam",
      sql`(${t.sourceKind} = 'health_campaign') = (${t.healthCampaignId} is not null)
        and (${t.sourceKind} in ('nominal_exams','on_demand_exams')) = (${t.examType} is not null)
        and (${t.sourceKind} = 'nominal_exams') = (${t.examScope} is not null)
        and (${t.examScope} is null or ${t.examScope} in ('clinical','complementary'))
        and (${t.sourceKind} <> 'nominal_exams' or ${t.examType} in ('admissional','periodic'))
        and (${t.sourceKind} <> 'on_demand_exams' or ${t.examType} in ('admissional','return_to_work','change_of_function','dismissal'))
        and (${t.category} <> 'complementary_exams' or ${t.examScope} = 'complementary')
        and (${t.category} <> 'occupational_exams' or ${t.examScope} is distinct from 'complementary')`,
    ),
    check(
      "ck_pcmso_schedule_actions_months",
      sql`(${t.sourceKind} not in ('nominal_exams','on_demand_exams') or cardinality(${t.plannedMonths}) = 0)
        and cardinality(${t.plannedMonths}) <= 12`,
    ),
    check(
      "ck_pcmso_schedule_actions_text",
      sql`char_length(btrim(${t.what})) between 1 and 2000 and char_length(btrim(${t.who})) between 1 and 2000
        and char_length(btrim(${t.how})) between 1 and 2000 and char_length(btrim(${t.where})) between 1 and 2000
        and char_length(btrim(${t.why})) between 1 and 2000
        and (${t.notes} is null or char_length(${t.notes}) <= 2000)
        and (${t.responsibleUserId} is null or char_length(${t.responsibleUserId}) <= 200)
        and ${t.itemNumber} > 0`,
    ),
    pgPolicy("pcmso_schedule_actions_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("pcmso_schedule_actions_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("pcmso_schedule_actions_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${t.updatedBy} = ${actor} and ${staffActor(t.orgId)}`,
    }),
    pgPolicy("pcmso_schedule_actions_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.pcmso_action_cycles c where c.id = ${t.cycleId} and c.org_id = ${t.orgId} and c.status <> 'closed')`,
      withCheck: sql`${t.updatedBy} = ${actor} and ${staffActor(t.orgId)}`,
    }),
    pgPolicy("pcmso_schedule_actions_delete", {
      as: "restrictive",
      for: "delete",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.pcmso_action_cycles c where c.id = ${t.cycleId} and c.org_id = ${t.orgId} and c.status = 'draft')`,
    }),
  ],
).enableRLS();

export type PcmsoScheduleAction = InferSelectModel<typeof pcmsoScheduleActions>;

export type PcmsoScheduleEventKind =
  | "baselined"
  | "closed"
  | "action_added"
  | "action_updated"
  | "rescheduled"
  | "performed"
  | "justified"
  | "cancelled"
  | "note"
  | "voided";

/**
 * Histórico só inclusão do cronograma anual: aprovação (com retrato), encerramento, ação
 * acrescentada/alterada (retrato), reprogramação (de/para, motivo), realização manual (data e
 * evidência), justificativa de atraso, cancelamento, nota e anulação (com motivo). Sem UPDATE nem
 * DELETE para o `app_runtime`; as regras que dependem de outros eventos ficam no gatilho.
 */
export const pcmsoScheduleEvents = pgTable(
  "pcmso_schedule_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    cycleId: uuid("cycle_id").notNull(),
    actionId: uuid("action_id"),
    kind: text("kind").$type<PcmsoScheduleEventKind>().notNull(),
    slotMonth: date("slot_month"),
    fromMonth: date("from_month"),
    toMonth: date("to_month"),
    performedOn: date("performed_on"),
    evidenceReference: text("evidence_reference"),
    reason: text("reason"),
    snapshot: jsonb("snapshot"),
    voidsId: uuid("voids_id"),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_pcmso_schedule_events_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_pcmso_schedule_events_cycle",
      columns: [t.cycleId, t.orgId, t.companyId],
      foreignColumns: [
        pcmsoActionCycles.id,
        pcmsoActionCycles.orgId,
        pcmsoActionCycles.companyId,
      ],
    }),
    foreignKey({
      name: "fk_pcmso_schedule_events_action",
      columns: [t.actionId, t.orgId, t.cycleId],
      foreignColumns: [
        pcmsoScheduleActions.id,
        pcmsoScheduleActions.orgId,
        pcmsoScheduleActions.cycleId,
      ],
    }),
    unique("uq_pcmso_schedule_events_scope").on(t.id, t.orgId, t.cycleId),
    foreignKey({
      name: "fk_pcmso_schedule_events_voids",
      columns: [t.voidsId, t.orgId, t.cycleId],
      foreignColumns: [t.id, t.orgId, t.cycleId],
    }),
    uniqueIndex("uq_pcmso_schedule_events_voids").on(t.voidsId),
    uniqueIndex("uq_pcmso_schedule_events_cycle_once")
      .on(t.cycleId, t.kind)
      .where(sql`${t.kind} in ('baselined','closed')`),
    index("idx_pcmso_schedule_events_cycle").on(t.orgId, t.cycleId, t.recordedAt),
    index("idx_pcmso_schedule_events_action").on(t.actionId, t.slotMonth),
    check(
      "ck_pcmso_schedule_events_kind",
      sql`${t.kind} in ('baselined','closed','action_added','action_updated','rescheduled','performed','justified','cancelled','note','voided')`,
    ),
    check(
      "ck_pcmso_schedule_events_months",
      sql`(${t.slotMonth} is null or extract(day from ${t.slotMonth}) = 1)
        and (${t.fromMonth} is null or extract(day from ${t.fromMonth}) = 1)
        and (${t.toMonth} is null or extract(day from ${t.toMonth}) = 1)`,
    ),
    check(
      "ck_pcmso_schedule_events_action",
      sql`(${t.kind} in ('baselined','closed')) = (${t.actionId} is null)`,
    ),
    check(
      "ck_pcmso_schedule_events_rescheduled",
      sql`(${t.kind} = 'rescheduled') = (${t.toMonth} is not null)
        and (${t.kind} = 'rescheduled') = (${t.fromMonth} is not null)
        and (${t.kind} <> 'rescheduled' or (${t.slotMonth} is not null and ${t.toMonth} <> ${t.fromMonth}
          and char_length(btrim(${t.reason})) between 10 and 2000))`,
    ),
    check(
      "ck_pcmso_schedule_events_performed",
      sql`(${t.kind} = 'performed') = (${t.performedOn} is not null)
        and (${t.kind} = 'performed') = (${t.evidenceReference} is not null)
        and (${t.kind} <> 'performed' or (${t.slotMonth} is not null and char_length(btrim(${t.evidenceReference})) between 5 and 500))`,
    ),
    check(
      "ck_pcmso_schedule_events_reason",
      sql`(${t.kind} not in ('justified','cancelled','voided') or char_length(btrim(coalesce(${t.reason}, ''))) between 10 and 2000)
        and (${t.kind} <> 'justified' or ${t.slotMonth} is not null)
        and (${t.kind} <> 'note' or char_length(btrim(coalesce(${t.reason}, ''))) between 3 and 2000)
        and (${t.reason} is null or char_length(${t.reason}) <= 2000)`,
    ),
    check(
      "ck_pcmso_schedule_events_void",
      sql`(${t.kind} = 'voided') = (${t.voidsId} is not null) and (${t.voidsId} is null or ${t.voidsId} <> ${t.id})`,
    ),
    check(
      "ck_pcmso_schedule_events_snapshot",
      sql`(${t.kind} in ('baselined','action_added','action_updated')) = (${t.snapshot} is not null)`,
    ),
    pgPolicy("pcmso_schedule_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("pcmso_schedule_events_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // D2: aprovação (evento `baselined`) e demais registros pela equipe do escritório, com autor.
    pgPolicy("pcmso_schedule_events_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = ${actor} and ${staffActor(t.orgId)}`,
    }),
  ],
).enableRLS();

export type PcmsoScheduleEvent = InferSelectModel<typeof pcmsoScheduleEvents>;

/**
 * Metas nominais de exame congeladas na aprovação (linha de base, §4.3): trabalhador × exame ×
 * ocorrência, com o mês previsto e a data-base usada. Só ids, códigos e datas: sem nome, resultado
 * ou aptidão (o nome é lido ao vivo só nas pendências). Só INSERT, e só com o ciclo em rascunho.
 * O trabalhador com meta não sai do cadastro (D12: `IN_USE`).
 */
export const pcmsoScheduleExamTargets = pgTable(
  "pcmso_schedule_exam_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    cycleId: uuid("cycle_id").notNull(),
    actionId: uuid("action_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    examType: text("exam_type").$type<"admissional" | "periodic">().notNull(),
    procedureCode: text("procedure_code").notNull(),
    otherDescription: text("other_description"),
    occurrence: smallint("occurrence").notNull().default(0),
    dueMonth: date("due_month").notNull(),
    basis: text("basis").$type<"last_exam" | "admission">().notNull(),
    basisDate: date("basis_date").notNull(),
    carriedOver: boolean("carried_over").notNull().default(false),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_pcmso_schedule_exam_targets_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_pcmso_schedule_exam_targets_cycle",
      columns: [t.cycleId, t.orgId, t.companyId],
      foreignColumns: [
        pcmsoActionCycles.id,
        pcmsoActionCycles.orgId,
        pcmsoActionCycles.companyId,
      ],
    }),
    foreignKey({
      name: "fk_pcmso_schedule_exam_targets_action",
      columns: [t.actionId, t.orgId, t.cycleId],
      foreignColumns: [
        pcmsoScheduleActions.id,
        pcmsoScheduleActions.orgId,
        pcmsoScheduleActions.cycleId,
      ],
    }),
    foreignKey({
      name: "fk_pcmso_schedule_exam_targets_employee",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }),
    uniqueIndex("uq_pcmso_schedule_exam_targets").on(
      t.cycleId,
      t.employeeId,
      t.examType,
      t.procedureCode,
      sql`coalesce(${t.otherDescription}, '')`,
      t.occurrence,
    ),
    index("idx_pcmso_schedule_exam_targets_employee").on(
      t.orgId,
      t.cycleId,
      t.employeeId,
    ),
    index("idx_pcmso_schedule_exam_targets_employee_fk").on(t.orgId, t.employeeId),
    check(
      "ck_pcmso_schedule_exam_targets_values",
      sql`${t.examType} in ('admissional','periodic') and ${t.basis} in ('last_exam','admission')
        and ${t.procedureCode} ~ '^[0-9]{4}$' and ${t.occurrence} >= 0
        and extract(day from ${t.dueMonth}) = 1
        and (${t.otherDescription} is null or char_length(${t.otherDescription}) <= 500)`,
    ),
    pgPolicy("pcmso_schedule_exam_targets_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("pcmso_schedule_exam_targets_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("pcmso_schedule_exam_targets_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actor} and ${staffActor(t.orgId)}`,
    }),
  ],
).enableRLS();

export type PcmsoScheduleExamTarget = InferSelectModel<typeof pcmsoScheduleExamTargets>;
