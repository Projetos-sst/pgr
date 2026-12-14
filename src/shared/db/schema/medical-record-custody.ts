import { sql, type InferSelectModel, type SQLWrapper } from "drizzle-orm";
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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { CPF_PATTERN_SOURCE } from "@/shared/domains/medicine/pgr-communication";

import { appRuntimeRole } from "../roles";
import { actorCompanyScope } from "./access-scope-policy";
import { companies } from "./companies";
import { employees } from "./employees";
import { medicos, pcmsoCoordinatorAssignments } from "./medicos";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;
const actorIsOwner = sql`exists (select 1 from public.org_memberships m where m.org_id = current_setting('app.current_org', true) and m.user_id = current_setting('app.current_actor', true) and m.role in ('owner','org:admin'))`;
// DDL de CHECK não aceita parâmetro: padrão literal do código (mesmo texto do domínio).
const cpfPattern = sql.raw(`'${CPF_PATTERN_SOURCE}'`);

const optionalNote = (col: SQLWrapper) =>
  sql`${col} is null or (char_length(btrim(${col})) between 1 and 1000 and ${col} !~ ${cpfPattern})`;

/**
 * A conta da sessão é a clínica (identidade verificada) do médico anterior ou do sucessor (o da
 * designação ligada no termo ou o ligado depois por `successor_designated`).
 */
const actorIsTransferDoctor = (orgId: SQLWrapper, transferId: SQLWrapper) =>
  sql`(exists (select 1 from public.medical_record_custody_transfers t
    join public.pcmso_coordinator_assignments a on a.org_id = t.org_id
      and a.id in (t.from_assignment_id, t.to_assignment_id)
    where t.id = ${transferId} and t.org_id = ${orgId}
      and a.medico_id in (select public.actor_clinical_medico_ids(t.org_id)))
  or exists (select 1 from public.medical_record_custody_transfer_events e
    join public.pcmso_coordinator_assignments a on a.org_id = e.org_id
      and a.id = e.successor_assignment_id
    where e.transfer_id = ${transferId} and e.org_id = ${orgId} and e.kind = 'successor_designated'
      and a.medico_id in (select public.actor_clinical_medico_ids(e.org_id))))`;

/**
 * Termo de transferência de prontuários (NOB-110, F6b, lacuna 3; NR-7 7.6.1.2). Nasce na mesma
 * transação da troca ou do encerramento do coordenador (R9). `to_assignment_id` nulo = sem
 * sucessor (D3.1). Inventário só com o que o owner vê sem abrir conteúdo clínico (trabalhadores e
 * exames da empresa) e o SHA-256 da lista ordenada. Nada é copiado nem movido. Só inclusão; FKs
 * compostas `RESTRICT`. Um termo por designação encerrada.
 */
export const medicalRecordCustodyTransfers = pgTable(
  "medical_record_custody_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    fromAssignmentId: uuid("from_assignment_id").notNull(),
    toAssignmentId: uuid("to_assignment_id"),
    transferOn: date("transfer_on").notNull(),
    inventoryCounts: jsonb("inventory_counts")
      .$type<{ employees: number; exams: number }>()
      .notNull(),
    inventorySha256: text("inventory_sha256").notNull(),
    physicalArchiveNote: text("physical_archive_note"),
    custodianNote: text("custodian_note"),
    openedBy: text("opened_by").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_custody_transfers_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_custody_transfers_from",
      columns: [t.fromAssignmentId, t.orgId, t.companyId],
      foreignColumns: [
        pcmsoCoordinatorAssignments.id,
        pcmsoCoordinatorAssignments.orgId,
        pcmsoCoordinatorAssignments.companyId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_custody_transfers_to",
      columns: [t.toAssignmentId, t.orgId, t.companyId],
      foreignColumns: [
        pcmsoCoordinatorAssignments.id,
        pcmsoCoordinatorAssignments.orgId,
        pcmsoCoordinatorAssignments.companyId,
      ],
    }).onDelete("restrict"),
    unique("uq_custody_transfers_identity").on(t.id, t.orgId, t.companyId),
    uniqueIndex("uq_custody_transfers_from").on(t.orgId, t.fromAssignmentId),
    index("idx_custody_transfers_company").on(t.orgId, t.companyId, t.transferOn),
    check(
      "ck_custody_transfers_inventory",
      sql`jsonb_typeof(${t.inventoryCounts}) = 'object' and ${t.inventorySha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check("ck_custody_transfers_archive", optionalNote(t.physicalArchiveNote)),
    check("ck_custody_transfers_custodian", optionalNote(t.custodianNote)),
    check(
      "ck_custody_transfers_not_self",
      sql`${t.toAssignmentId} is null or ${t.toAssignmentId} <> ${t.fromAssignmentId}`,
    ),
    pgPolicy("custody_transfers_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("custody_transfers_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("custody_transfers_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("custody_transfers_owner_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${actorIsOwner} and ${t.openedBy} = ${actor}`,
    }),
  ],
).enableRLS();

export type MedicalRecordCustodyTransfer = InferSelectModel<
  typeof medicalRecordCustodyTransfers
>;

/**
 * Lista nominal do termo: trabalhador e quantidade de exames da empresa. Sem conteúdo clínico.
 * Leitura só do owner e dos médicos anterior e sucessor (D3.4); colaborador vê só as contagens.
 */
export const medicalRecordCustodyTransferItems = pgTable(
  "medical_record_custody_transfer_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    examCount: integer("exam_count").notNull(),
  },
  (t) => [
    foreignKey({
      name: "fk_custody_transfer_items_transfer",
      columns: [t.transferId, t.orgId, t.companyId],
      foreignColumns: [
        medicalRecordCustodyTransfers.id,
        medicalRecordCustodyTransfers.orgId,
        medicalRecordCustodyTransfers.companyId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_custody_transfer_items_employee",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete("restrict"),
    uniqueIndex("uq_custody_transfer_items").on(t.orgId, t.transferId, t.employeeId),
    check("ck_custody_transfer_items_count", sql`${t.examCount} > 0`),
    pgPolicy("custody_transfer_items_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("custody_transfer_items_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("custody_transfer_items_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("custody_transfer_items_read", {
      as: "restrictive",
      for: "select",
      to: appRuntimeRole,
      using: sql`${actorIsOwner} or ${actorIsTransferDoctor(t.orgId, t.transferId)}`,
    }),
    pgPolicy("custody_transfer_items_owner_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: actorIsOwner,
    }),
  ],
).enableRLS();

/**
 * Eventos do termo (só inclusão): aceite, aceite com ressalvas e "não recebido" pela conta clínica
 * do sucessor (`medico_id` = quem aceitou); guarda pela organização e cancelamento pelo owner;
 * `successor_designated` (owner) liga o sucessor a um termo aberto sem sucessor (encerramento antes
 * da nova designação). Transições e "o médico é o sucessor" conferidos por gatilho (a policy não
 * consulta a própria tabela).
 */
export const medicalRecordCustodyTransferEvents = pgTable(
  "medical_record_custody_transfer_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    transferId: uuid("transfer_id").notNull(),
    kind: text("kind")
      .$type<
        | "accepted"
        | "accepted_with_reservations"
        | "not_received"
        | "custody_by_organization"
        | "cancelled"
        | "successor_designated"
      >()
      .notNull(),
    note: text("note"),
    medicoId: uuid("medico_id"),
    successorAssignmentId: uuid("successor_assignment_id"),
    actorUserId: text("actor_user_id").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_custody_transfer_events_transfer",
      columns: [t.transferId, t.orgId, t.companyId],
      foreignColumns: [
        medicalRecordCustodyTransfers.id,
        medicalRecordCustodyTransfers.orgId,
        medicalRecordCustodyTransfers.companyId,
      ],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_custody_transfer_events_medico",
      columns: [t.medicoId, t.orgId],
      foreignColumns: [medicos.id, medicos.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_custody_transfer_events_successor",
      columns: [t.successorAssignmentId, t.orgId, t.companyId],
      foreignColumns: [
        pcmsoCoordinatorAssignments.id,
        pcmsoCoordinatorAssignments.orgId,
        pcmsoCoordinatorAssignments.companyId,
      ],
    }).onDelete("restrict"),
    index("idx_custody_transfer_events_transfer").on(t.orgId, t.transferId, t.recordedAt),
    check(
      "ck_custody_transfer_events_kind",
      sql`${t.kind} in ('accepted','accepted_with_reservations','not_received','custody_by_organization','cancelled','successor_designated')`,
    ),
    check(
      "ck_custody_transfer_events_medico",
      sql`(${t.kind} in ('accepted','accepted_with_reservations','not_received')) = (${t.medicoId} is not null)`,
    ),
    check(
      "ck_custody_transfer_events_successor",
      sql`(${t.kind} = 'successor_designated') = (${t.successorAssignmentId} is not null)`,
    ),
    check(
      "ck_custody_transfer_events_note",
      sql`(${t.note} is null or (char_length(btrim(${t.note})) between 10 and 2000 and ${t.note} !~ ${cpfPattern}))
        and (${t.kind} in ('accepted','successor_designated') or ${t.note} is not null)`,
    ),
    pgPolicy("custody_transfer_events_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("custody_transfer_events_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    pgPolicy("custody_transfer_events_actor_scope", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: actorCompanyScope(t.companyId),
      withCheck: actorCompanyScope(t.companyId),
    }),
    pgPolicy("custody_transfer_events_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      // Sucessor: a conta clínica do `medico_id`; que ele é o sucessor do termo, o gatilho confere.
      withCheck: sql`${t.actorUserId} = ${actor} and (
        (${t.kind} in ('accepted','accepted_with_reservations','not_received')
          and ${t.medicoId} in (select public.actor_clinical_medico_ids(${t.orgId})))
        or (${t.kind} in ('custody_by_organization','cancelled','successor_designated') and ${actorIsOwner}))`,
    }),
  ],
).enableRLS();

export type MedicalRecordCustodyTransferEvent = InferSelectModel<
  typeof medicalRecordCustodyTransferEvents
>;
