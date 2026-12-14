import { sql, type InferSelectModel, type SQLWrapper } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { actorCompanyScope } from "./access-scope-policy";
import { companies } from "./companies";
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import { employees } from "./employees";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

/** Ator da sessão é da equipe do escritório (owner/collaborator). */
const staffActor = (orgId: SQLWrapper) =>
  sql`exists (select 1 from public.org_memberships om where om.org_id = ${orgId}
    and om.user_id = ${actor} and om.role in ('owner','collaborator','org:admin','org:member'))`;

/**
 * Conta da sessão é o coordenador do PCMSO EM VIGOR HOJE na empresa (designação única, NOB-109),
 * com identidade verificada (`actor_clinical_medico_ids`, NOB-158), e é o médico informado.
 */
const coordinatorFor = (orgId: SQLWrapper, companyId: SQLWrapper, medico: SQLWrapper) =>
  sql`exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = ${orgId} and a.company_id = ${companyId} and a.medico_id = ${medico}
          and ${coordinatorAssignmentInForceToday("a")}
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))`;

/**
 * Histórico de lotação do funcionário (NOB-110, F6a, lacuna 5; NR-7 7.5.10). Só inclusão e
 * escrito SÓ pelo gatilho `employees_assignment_history` em toda troca de GES, função ou empresa
 * (`IS DISTINCT FROM`), por qualquer caminho (app, REST, SQL ou exclusão do GES/função), quando a
 * empresa antiga ou a nova tem o módulo de Medicina ativo na hora da troca (revisão F6a, P1:
 * empresa só PGR não ganha histórico nem guarda). A data da mudança vem de
 * `app.assignment_effective_on` (transação do app); sem valor, hoje em São Paulo; nunca futura.
 * - `company_id`: empresa NOVA (FK composta, RESTRICT); `previous_*`: proveniência, sem FK;
 * - `recorded_by`: ator da sessão; nulo só em escrita sem ator (import, seed, manutenção).
 * Visibilidade como a de `employees` (escopo da conta por empresa). A comparação de riscos e a
 * avaliação do médico ficam em `assignment_change_risk_assessments` (módulo de Medicina).
 */
export const employeeAssignmentChanges = pgTable(
  "employee_assignment_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    previousCompanyId: uuid("previous_company_id"),
    previousGesId: uuid("previous_ges_id"),
    previousJobRoleId: uuid("previous_job_role_id"),
    newGesId: uuid("new_ges_id"),
    newJobRoleId: uuid("new_job_role_id"),
    effectiveOn: date("effective_on").notNull(),
    recordedBy: text("recorded_by"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Revisão F6a (P1): origem da troca. `employee_update` = cadastro (app, REST, SQL);
     * `ges_deleted` / `job_role_deleted` = exclusão do GES ou da função (`SET NULL` no funcionário),
     * que deixa a exposição desconhecida ("a avaliar").
     */
    origin: text("origin", {
      enum: ["employee_update", "ges_deleted", "job_role_deleted"],
    })
      .notNull()
      .default("employee_update"),
  },
  (t) => [
    foreignKey({
      name: "fk_employee_assignment_changes_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_employee_assignment_changes_employee",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete("restrict"),
    unique("uq_employee_assignment_changes_identity").on(t.id, t.orgId, t.companyId),
    index("idx_employee_assignment_changes_employee").on(
      t.orgId,
      t.employeeId,
      t.effectiveOn,
    ),
    index("idx_employee_assignment_changes_company").on(
      t.orgId,
      t.companyId,
      t.effectiveOn,
    ),
    check(
      "ck_employee_assignment_changes_origin",
      sql`${t.origin} in ('employee_update','ges_deleted','job_role_deleted')`,
    ),
    check(
      "ck_employee_assignment_changes_changed",
      sql`(${t.previousCompanyId}, ${t.previousGesId}, ${t.previousJobRoleId}) is distinct from (${t.companyId}, ${t.newGesId}, ${t.newJobRoleId})`,
    ),
    pgPolicy("employee_assignment_changes_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("employee_assignment_changes_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    // O autor é o ator da sessão (ou nenhum, em escrita sem ator). A inclusão direta, fora do
    // gatilho, é recusada pelo gatilho de guarda da tabela.
    pgPolicy("employee_assignment_changes_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} is not distinct from nullif(${actor}, '')`,
    }),
  ],
).enableRLS();

export type EmployeeAssignmentChange = InferSelectModel<typeof employeeAssignmentChanges>;

/**
 * Avaliação da mudança de lotação quanto aos riscos (NOB-110, F6a; NR-7 7.5.10). Só inclusão; a
 * situação (pendência) é derivada na leitura pela avaliação mais recente.
 * - `system_comparison`: comparação do sistema na mesma transação da troca (equipe do escritório);
 * - `medical_waiver` / `medical_required`: ato do coordenador do PCMSO em vigor (conta vinculada),
 *   sempre com justificativa (D5.5). Nunca automático.
 * Riscos só como tipo e descrição do PGR; nada clínico. Módulo de Medicina da empresa.
 */
export const assignmentChangeRiskAssessments = pgTable(
  "assignment_change_risk_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    changeId: uuid("change_id").notNull(),
    kind: text("kind")
      .$type<"system_comparison" | "medical_waiver" | "medical_required">()
      .notNull(),
    outcome: text("outcome")
      .$type<"changed" | "unchanged" | "unknown" | "company_change">()
      .notNull(),
    previousRisks: jsonb("previous_risks").$type<
      { agentType: string; description: string }[] | null
    >(),
    newRisks: jsonb("new_risks").$type<
      { agentType: string; description: string }[] | null
    >(),
    basisSources: jsonb("basis_sources").$type<
      { id: string; version: string; fingerprint: string | null }[] | null
    >(),
    justification: text("justification"),
    medicoId: uuid("medico_id"),
    actorUserId: text("actor_user_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_assignment_change_risk_assessments_change",
      columns: [t.changeId, t.orgId, t.companyId],
      foreignColumns: [
        employeeAssignmentChanges.id,
        employeeAssignmentChanges.orgId,
        employeeAssignmentChanges.companyId,
      ],
    }).onDelete("restrict"),
    index("idx_assignment_change_risk_assessments_change").on(
      t.orgId,
      t.changeId,
      t.recordedAt,
    ),
    check(
      "ck_assignment_change_risk_assessments_kind",
      sql`${t.kind} in ('system_comparison','medical_waiver','medical_required')`,
    ),
    check(
      "ck_assignment_change_risk_assessments_outcome",
      sql`${t.outcome} in ('changed','unchanged','unknown','company_change')`,
    ),
    check(
      "ck_assignment_change_risk_assessments_author",
      sql`(${t.kind} = 'system_comparison' and ${t.medicoId} is null and ${t.justification} is null)
        or (${t.kind} in ('medical_waiver','medical_required') and ${t.medicoId} is not null
          and ${t.justification} is not null and char_length(btrim(${t.justification})) between 20 and 2000)`,
    ),
    pgPolicy("assignment_change_risk_assessments_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("assignment_change_risk_assessments_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("assignment_change_risk_assessments_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("assignment_change_risk_assessments_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.actorUserId} = ${actor} and (
        (${t.kind} = 'system_comparison' and ${staffActor(t.orgId)})
        or (${t.kind} in ('medical_waiver','medical_required') and ${coordinatorFor(t.orgId, t.companyId, t.medicoId)}))`,
    }),
  ],
).enableRLS();

export type AssignmentChangeRiskAssessment = InferSelectModel<
  typeof assignmentChangeRiskAssessments
>;
