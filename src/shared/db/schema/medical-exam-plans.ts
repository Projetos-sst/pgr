import { sql, type InferSelectModel, type SQL } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { clinics } from "./clinics";
import { companies } from "./companies";
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import type { examType } from "./health-exams";
import { medicos } from "./medicos";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

/**
 * Plano de exames por grupo de exposição (NOB-150, MED-15): proposta a partir dos riscos
 * validados (NOB-147) que o médico coordenador revisa (mantém, retira com justificativa,
 * acrescenta, ajusta a periodicidade) e aprova. Versionado: aprovar substitui o anterior, que
 * fica "superseded"; nada é apagado. Aprovado não muda (itens só mudam em rascunho).
 */
export const examPlanStatus = pgEnum("exam_plan_status", [
  "draft",
  "approved",
  "superseded",
]);
export const examPlanItemOrigin = pgEnum("exam_plan_item_origin", ["suggested", "added"]);
export const examPlanItemDecision = pgEnum("exam_plan_item_decision", [
  "kept",
  "removed",
]);

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

/**
 * A conta da sessão é a coordenadora do PCMSO da empresa: designação em vigor hoje e única
 * (NOB-109/NOB-144) + vínculo aberto da conta ao profissional (NOB-149) + profissional ativo +
 * associação viva. Mesmo predicado de `assertActorIsCompanyCoordinator`, imposto também no banco.
 */
export function actorCoordinatesCompany(
  org: AnyPgColumn | SQL,
  company: AnyPgColumn | SQL,
) {
  // NOB-158: coordenador com identidade verificada (função central), nunca o vínculo sozinho.
  return sql`exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = ${org} and a.company_id = ${company}
      and ${coordinatorAssignmentInForceToday("a")}
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))`;
}

/**
 * O médico `medico` é o coordenador em vigor hoje (designação única) da empresa E é da conta da
 * sessão com identidade verificada (NOB-158). Usado para amarrar `approved_by_medico_id` ao ator.
 */
export function actorMedicoCoordinatesCompany(
  org: AnyPgColumn | SQL,
  company: AnyPgColumn | SQL,
  medico: AnyPgColumn | SQL,
) {
  return sql`exists (select 1 from public.pcmso_coordinator_assignments a
    where a.org_id = ${org} and a.company_id = ${company} and a.medico_id = ${medico}
      and ${coordinatorAssignmentInForceToday("a")}
      and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))`;
}

/** A conta da sessão é da equipe do escritório (owner ou colaborador; nunca o perfil cliente). */
function actorIsOfficeStaff(org: AnyPgColumn | SQL) {
  return sql`exists (select 1 from public.org_memberships om where om.org_id = ${org}
    and om.user_id = ${actor} and om.role in ('owner','collaborator','org:admin','org:member'))`;
}

export const medicalExamPlans = pgTable(
  "medical_exam_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    version: integer("version").notNull(),
    status: examPlanStatus("status").notNull().default("draft"),
    /** Fontes de risco (id, tipo, versão) e versões das regras e do catálogo usadas na proposta. */
    basedOn: jsonb("based_on").notNull(),
    rulesVersion: text("rules_version").notNull(),
    catalogVersion: text("catalog_version").notNull(),
    preparedBy: text("prepared_by").notNull(),
    approvedByUser: text("approved_by_user"),
    approvedByMedicoId: uuid("approved_by_medico_id"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvalNote: text("approval_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_exam_plans_identity").on(t.id, t.orgId, t.companyId),
    unique("uq_exam_plans_version").on(t.orgId, t.companyId, t.version),
    uniqueIndex("uq_exam_plans_open_draft")
      .on(t.orgId, t.companyId)
      .where(sql`${t.status} = 'draft'`),
    uniqueIndex("uq_exam_plans_approved")
      .on(t.orgId, t.companyId)
      .where(sql`${t.status} = 'approved'`),
    foreignKey({
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.approvedByMedicoId, t.orgId],
      foreignColumns: [medicos.id, medicos.orgId],
    }).onDelete("restrict"),
    index("idx_exam_plans_company").on(t.orgId, t.companyId, t.version),
    check("ck_exam_plans_version", sql`${t.version} > 0`),
    check(
      "ck_exam_plans_approval",
      // Rascunho nunca tem aprovação; aprovado sempre tem. Substituído tem aprovação (aprovado
      // anterior) ou não tem (rascunho descartado por ter ficado desatualizado).
      sql`(${t.status} <> 'draft' or ${t.approvedAt} is null) and (${t.status} <> 'approved' or ${t.approvedAt} is not null) and (${t.approvedAt} is null) = (${t.approvedByUser} is null) and (${t.approvedAt} is null) = (${t.approvedByMedicoId} is null)`,
    ),
    pgPolicy("exam_plans_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("exam_plans_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // A equipe prepara o rascunho; ninguém insere plano já aprovado.
    pgPolicy("exam_plans_draft_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.status} = 'draft' and ${t.preparedBy} = ${actor}`,
    }),
    // Só a coordenadora aprova ou substitui o aprovado anterior. Aprovar grava a própria conta
    // (approved_by_user = ator) E o próprio médico, que é o coordenador em vigor hoje da empresa
    // pela conta verificada (approved_by_medico_id ∈ actor_clinical_medico_ids) — não dá para
    // aprovar em nome de outro médico. A equipe do escritório (ou a coordenadora) só pode arquivar
    // um RASCUNHO como substituído sem nenhum dado de aprovação (rascunho desatualizado descartado
    // ao preparar o novo). A policy não vê a linha antiga: reescrever aprovação já gravada
    // (approved_* e nota), dar aprovação a rascunho descartado e sair de "superseded" é barrado
    // pelo gatilho `medical_exam_plans_transition_guard` (SQL custom da migration).
    pgPolicy("exam_plans_coordinator_transition", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: sql`(${t.status} in ('draft','approved') and ${actorCoordinatesCompany(t.orgId, t.companyId)})
        or (${t.status} = 'draft' and ${actorIsOfficeStaff(t.orgId)})`,
      withCheck: sql`(${t.status} = 'approved' and ${t.approvedByUser} = ${actor}
          and ${actorMedicoCoordinatesCompany(t.orgId, t.companyId, t.approvedByMedicoId)})
        or (${t.status} = 'superseded' and ${t.approvedAt} is not null
          and ${actorCoordinatesCompany(t.orgId, t.companyId)})
        or (${t.status} = 'superseded' and ${t.approvedAt} is null and ${t.approvedByUser} is null
          and ${t.approvedByMedicoId} is null and ${t.approvalNote} is null
          and (${actorIsOfficeStaff(t.orgId)} or ${actorCoordinatesCompany(t.orgId, t.companyId)}))`,
    }),
  ],
).enableRLS();

export const medicalExamPlanItems = pgTable(
  "medical_exam_plan_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    planId: uuid("plan_id").notNull(),
    exposureGroup: text("exposure_group").notNull(),
    jobRole: text("job_role").notNull().default(""),
    procedureCode: text("procedure_code").notNull(),
    otherDescription: text("other_description"),
    origin: examPlanItemOrigin("origin").notNull(),
    ruleId: text("rule_id"),
    decision: examPlanItemDecision("decision").notNull().default("kept"),
    justification: text("justification"),
    periodicity: text("periodicity").notNull(),
    /**
     * Tipos de exame ocupacional em que o procedimento é feito (valores do enum `exam_type` da
     * saúde ocupacional; NR-7 7.5.6). Nulo/vazio = a definir (planos aprovados antes da 0100).
     */
    examTypes: text("exam_types").array().$type<(typeof examType.enumValues)[number][]>(),
    /** Intervalo do periódico em meses (1 a 60); obrigatório quando `periodic` está nos tipos. */
    periodicityMonths: integer("periodicity_months"),
    /** Clínica/local que executa o exame (nulo = a definir). RESTRICT: clínica em uso não sai. */
    clinicId: uuid("clinic_id"),
    /**
     * GES de origem no PGR interno (proveniência do rascunho, sem FK): o cronograma casa os
     * trabalhadores pelo id quando há; senão, pelo nome do grupo (PGR externo).
     */
    gesId: uuid("ges_id"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => {
    const draftPlan = sql`exists (select 1 from public.medical_exam_plans p where p.id = ${t.planId} and p.org_id = ${t.orgId} and p.status = 'draft')`;
    const coordinator = actorCoordinatesCompany(t.orgId, t.companyId);
    return [
      foreignKey({
        columns: [t.planId, t.orgId, t.companyId],
        foreignColumns: [
          medicalExamPlans.id,
          medicalExamPlans.orgId,
          medicalExamPlans.companyId,
        ],
      }).onDelete("restrict"),
      uniqueIndex("uq_exam_plan_items_procedure").on(
        t.planId,
        t.exposureGroup,
        t.jobRole,
        t.procedureCode,
      ),
      index("idx_exam_plan_items_plan").on(t.orgId, t.planId),
      foreignKey({
        name: "fk_exam_plan_items_clinic",
        columns: [t.clinicId, t.orgId],
        foreignColumns: [clinics.id, clinics.orgId],
      }).onDelete("restrict"),
      index("idx_exam_plan_items_clinic").on(t.orgId, t.clinicId),
      check(
        "ck_exam_plan_items_exam_types",
        sql`${t.examTypes} is null or ${t.examTypes} <@ array['admissional','periodic','change_of_function','return_to_work','dismissal']::text[]`,
      ),
      check(
        "ck_exam_plan_items_periodicity_months",
        sql`${t.periodicityMonths} is null or ${t.periodicityMonths} between 1 and 60`,
      ),
      check(
        "ck_exam_plan_items_periodic_months",
        sql`${t.examTypes} is null or ${t.decision} = 'removed' or not ('periodic' = any(${t.examTypes})) or ${t.periodicityMonths} is not null`,
      ),
      check("ck_exam_plan_items_code", sql`${t.procedureCode} ~ '^[0-9]{4}$'`),
      check(
        "ck_exam_plan_items_other",
        sql`(${t.procedureCode} = '9999') = (${t.otherDescription} is not null)`,
      ),
      check(
        "ck_exam_plan_items_origin",
        sql`(${t.origin} = 'suggested') = (${t.ruleId} is not null)`,
      ),
      // Retirar e acrescentar exigem justificativa do médico (MED-15).
      check(
        "ck_exam_plan_items_justification",
        sql`(${t.decision} = 'kept' and ${t.origin} = 'suggested') or ${t.justification} is not null`,
      ),
      pgPolicy("exam_plan_items_isolation", {
        for: "all",
        to: appRuntimeRole,
        using: tenantScope,
        withCheck: tenantScope,
      }),
      pgPolicy("exam_plan_items_module_access", {
        as: "restrictive",
        for: "all",
        to: appRuntimeRole,
        using: companyModuleScope(t.orgId, t.companyId, "medicine"),
        withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
      }),
      // Itens só entram em rascunho: sugeridos pela equipe ao preparar; acrescentados só pela coordenadora.
      pgPolicy("exam_plan_items_insert", {
        as: "restrictive",
        for: "insert",
        to: appRuntimeRole,
        withCheck: sql`${draftPlan} and ${t.createdBy} = ${actor} and (${t.origin} = 'suggested' or ${coordinator})`,
      }),
      // Decisões (manter, retirar, periodicidade) só da coordenadora, e só em rascunho.
      pgPolicy("exam_plan_items_coordinator_update", {
        as: "restrictive",
        for: "update",
        to: appRuntimeRole,
        using: sql`${draftPlan} and ${coordinator}`,
        withCheck: sql`${draftPlan} and ${coordinator} and ${t.updatedBy} = ${actor}`,
      }),
    ];
  },
).enableRLS();

/** Trilha das decisões médicas do plano (append-only). */
export const medicalExamPlanEvents = pgTable(
  "medical_exam_plan_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    planId: uuid("plan_id").notNull(),
    actor: text("actor").notNull(),
    event: text("event").notNull(),
    details: jsonb("details").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.planId, t.orgId, t.companyId],
      foreignColumns: [
        medicalExamPlans.id,
        medicalExamPlans.orgId,
        medicalExamPlans.companyId,
      ],
    }).onDelete("restrict"),
    index("idx_exam_plan_events_plan").on(t.orgId, t.planId, t.createdAt),
    pgPolicy("exam_plan_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("exam_plan_events_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("exam_plan_events_actor_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.actor} = ${actor}`,
    }),
  ],
).enableRLS();

/**
 * Atividades críticas do plano (NOB-110; NR-7 7.5.3 e 7.5.19.2): o médico coordenador declara, por
 * grupo de exposição (e, opcionalmente, função), as atividades do catálogo fechado
 * (`SPECIFIC_ACTIVITIES`: altura, espaço confinado, radiação ionizante) que exigem a aptidão
 * específica consignada no ASO. Mesma autoridade dos itens: só a coordenadora, só em rascunho;
 * aprovado não muda. Plano anterior à 0104 não tem nenhuma, e nada é preenchido automaticamente
 * (nem inferido de nome de risco ou do PGR). Sem UPDATE: retirar é DELETE no rascunho.
 */
export const medicalExamPlanCriticalActivities = pgTable(
  "medical_exam_plan_critical_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    planId: uuid("plan_id").notNull(),
    exposureGroup: text("exposure_group").notNull(),
    /** Vazio = vale para o grupo todo (mesma convenção dos itens do plano). */
    jobRole: text("job_role").notNull().default(""),
    /**
     * GES do PGR interno (proveniência, sem FK, como `medical_exam_plan_items.ges_id`): o ASO casa
     * o trabalhador pelo id quando há; senão, pelo nome do grupo (PGR externo).
     */
    gesId: uuid("ges_id"),
    activityCode: text("activity_code").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => {
    const draftPlan = sql`exists (select 1 from public.medical_exam_plans p where p.id = ${t.planId} and p.org_id = ${t.orgId} and p.status = 'draft')`;
    const coordinator = actorCoordinatesCompany(t.orgId, t.companyId);
    return [
      foreignKey({
        name: "fk_exam_plan_critical_activities_plan",
        columns: [t.planId, t.orgId, t.companyId],
        foreignColumns: [
          medicalExamPlans.id,
          medicalExamPlans.orgId,
          medicalExamPlans.companyId,
        ],
      }).onDelete("restrict"),
      uniqueIndex("uq_exam_plan_critical_activities").on(
        t.planId,
        t.exposureGroup,
        t.jobRole,
        t.activityCode,
      ),
      index("idx_exam_plan_critical_activities_plan").on(t.orgId, t.planId),
      check(
        "ck_exam_plan_critical_activities_code",
        sql`${t.activityCode} in ('height_work','confined_space','ionizing_radiation')`,
      ),
      check(
        "ck_exam_plan_critical_activities_group",
        sql`char_length(btrim(${t.exposureGroup})) between 1 and 500 and char_length(${t.jobRole}) <= 500`,
      ),
      pgPolicy("exam_plan_critical_activities_isolation", {
        for: "all",
        to: appRuntimeRole,
        using: tenantScope,
        withCheck: tenantScope,
      }),
      pgPolicy("exam_plan_critical_activities_module_access", {
        as: "restrictive",
        for: "all",
        to: appRuntimeRole,
        using: companyModuleScope(t.orgId, t.companyId, "medicine"),
        withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
      }),
      // Só a coordenadora em vigor (identidade verificada), só em rascunho, com a própria conta.
      pgPolicy("exam_plan_critical_activities_insert", {
        as: "restrictive",
        for: "insert",
        to: appRuntimeRole,
        withCheck: sql`${draftPlan} and ${t.createdBy} = ${actor} and ${coordinator}`,
      }),
      pgPolicy("exam_plan_critical_activities_delete", {
        as: "restrictive",
        for: "delete",
        to: appRuntimeRole,
        using: sql`${draftPlan} and ${coordinator}`,
      }),
    ];
  },
).enableRLS();

export type MedicalExamPlan = InferSelectModel<typeof medicalExamPlans>;
export type MedicalExamPlanItem = InferSelectModel<typeof medicalExamPlanItems>;
export type MedicalExamPlanEvent = InferSelectModel<typeof medicalExamPlanEvents>;
export type MedicalExamPlanCriticalActivity = InferSelectModel<
  typeof medicalExamPlanCriticalActivities
>;
