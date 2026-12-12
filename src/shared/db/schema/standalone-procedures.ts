import { sql, type InferSelectModel } from "drizzle-orm";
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

import { appRuntimeRole } from "../roles";
import { clinics } from "./clinics";
import { companies } from "./companies";
import { employees } from "./employees";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actorSetting = sql`current_setting('app.current_actor', true)`;
const officeStaffActor = (orgId: unknown) =>
  sql`exists (select 1 from public.org_memberships om where om.org_id = ${orgId}
    and om.user_id = current_setting('app.current_actor', true)
    and om.role in ('owner','collaborator','org:admin','org:member'))`;

export type StandaloneResultStatus = "pending" | "available";

/**
 * Exame complementar realizado SEM exame clínico (NOB-110, F2d; NR-7 7.5.19.3), por exemplo pela
 * periodicidade própria do complementar no PCMSO. Não é exame ocupacional: não tem aptidão, não
 * gera ASO, não entra na readiness, nas impressões digitais nem no S-2220, e não é aproveitado no
 * ASO (D1.5). Entra no cronograma (último do mesmo procedimento). Guarda só a indicação (Tabela 27),
 * a data e a SITUAÇÃO do resultado (pendente ou disponível): nunca o resultado, a interpretação
 * ou texto clínico (CEM art. 73 e 76). É prontuário (NR-7 7.6.1): sem DELETE para o app; a
 * correção é a anulação auditada em `health_record_lifecycle_events` (0108, `standalone_procedure`).
 * Empresa e trabalhador são gravados na criação e não mudam (gatilho). FKs RESTRICT: excluir a
 * empresa ou o funcionário com avulso é recusado (IN_USE).
 */
export const standaloneComplementaryProcedures = pgTable(
  "standalone_complementary_procedures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    procedureCode: text("procedure_code").notNull(),
    otherDescription: text("other_description"),
    performedAt: date("performed_at").notNull(),
    resultStatus: text("result_status")
      .$type<StandaloneResultStatus>()
      .notNull()
      .default("pending"),
    resultAvailableOn: date("result_available_on"),
    clinicId: uuid("clinic_id"),
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    annulledAt: timestamp("annulled_at", { withTimezone: true }),
    annulledBy: text("annulled_by"),
    annulmentReason: text("annulment_reason"),
  },
  (t) => [
    foreignKey({
      name: "fk_standalone_procedures_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_standalone_procedures_employee",
      columns: [t.employeeId, t.orgId],
      foreignColumns: [employees.id, employees.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_standalone_procedures_clinic",
      columns: [t.clinicId, t.orgId],
      foreignColumns: [clinics.id, clinics.orgId],
    }).onDelete("restrict"),
    // Alvo das FKs dos recibos: o recibo é sempre do mesmo avulso, trabalhador e empresa.
    unique("uq_standalone_procedures_identity").on(
      t.id,
      t.orgId,
      t.companyId,
      t.employeeId,
    ),
    // Um registro ativo por trabalhador, procedimento e data (no 9999, também a descrição).
    uniqueIndex("uq_standalone_procedures_active")
      .on(
        t.orgId,
        t.employeeId,
        t.procedureCode,
        t.performedAt,
        sql`coalesce(${t.otherDescription}, '')`,
      )
      .where(sql`${t.annulledAt} is null`),
    index("idx_standalone_procedures_employee").on(t.orgId, t.employeeId, t.performedAt),
    index("idx_standalone_procedures_company").on(t.orgId, t.companyId),
    // O exame clínico (0295) nunca é avulso: sem exame clínico não há ASO nem aptidão.
    check(
      "ck_standalone_procedures_code",
      sql`${t.procedureCode} ~ '^[0-9]{4}$' and ${t.procedureCode} <> '0295'`,
    ),
    check(
      "ck_standalone_procedures_other",
      sql`(${t.procedureCode} = '9999') = (${t.otherDescription} is not null)
        and (${t.otherDescription} is null or char_length(btrim(${t.otherDescription})) between 1 and 500)`,
    ),
    check(
      "ck_standalone_procedures_result",
      sql`${t.resultStatus} in ('pending','available')
        and (${t.resultStatus} = 'available') = (${t.resultAvailableOn} is not null)
        and (${t.resultAvailableOn} is null or ${t.resultAvailableOn} >= ${t.performedAt})`,
    ),
    check(
      "ck_standalone_procedures_annulment",
      sql`(${t.annulledAt} is null and ${t.annulledBy} is null and ${t.annulmentReason} is null) or (${t.annulledAt} is not null and ${t.annulledBy} is not null and char_length(btrim(${t.annulmentReason})) between 10 and 2000)`,
    ),
    pgPolicy("standalone_complementary_procedures_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("standalone_complementary_procedures_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Equipe do escritório como autora; trabalhador vinculado à empresa hoje; nasce não anulado.
    pgPolicy("standalone_complementary_procedures_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.createdBy} = ${actorSetting} and ${t.updatedBy} = ${actorSetting}
        and ${t.annulledAt} is null
        and ${officeStaffActor(t.orgId)}
        and exists (select 1 from public.employees e where e.id = ${t.employeeId}
          and e.org_id = ${t.orgId} and e.company_id = ${t.companyId})`,
    }),
    // Só registro não anulado é alterado (as colunas permitidas estão no GRANT da 0112); a
    // anulação vem do gatilho do evento de ciclo de vida, que não passa por esta policy.
    pgPolicy("standalone_complementary_procedures_update", {
      as: "restrictive",
      for: "update",
      to: appRuntimeRole,
      using: sql`${t.annulledAt} is null`,
      withCheck: sql`${t.updatedBy} = ${actorSetting} and ${officeStaffActor(t.orgId)}`,
    }),
  ],
).enableRLS();

export type StandaloneComplementaryProcedure = InferSelectModel<
  typeof standaloneComplementaryProcedures
>;

export type ResultReceiptKind = "delivered" | "physical_copy_requested" | "voided";
export type ResultReceiptMethod = "physical_copy" | "digital_copy";
export type ResultReceiptDeliveredByKind = "health_team" | "clinic" | "office";
export type ResultReceiptEvidenceKind = "signed_receipt" | "channel_confirmation";

/**
 * Recibo de entrega do resultado do complementar avulso ao trabalhador (NOB-110, F2d; NR-7
 * 7.5.19.3; NR-01 1.4.1 b III). Eventos só de inclusão, espelho de `aso_deliveries`:
 * - `delivered`: entrega do resultado (só com resultado disponível, D1.3), com data e hora, meio,
 *   quem entregou e o RETRATO congelado do recibo (`content` + SHA-256). Lista fechada, sem
 *   resultado, interpretação, aptidão ou CID. Comprovante opcional; com recibo assinado pelo
 *   trabalhador anexado, a entrega fica comprovada (D1.6);
 * - `physical_copy_requested`: o trabalhador pediu a via física (a qualquer momento);
 * - `voided`: correção de um registro anterior, com motivo; nada é alterado ou apagado.
 * Avulso anulado não recebe nenhum registro; os anteriores ficam.
 */
export const complementaryResultReceipts = pgTable(
  "complementary_result_receipts",
  {
    id: uuid("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    procedureId: uuid("procedure_id").notNull(),
    kind: text("kind").$type<ResultReceiptKind>().notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    method: text("method").$type<ResultReceiptMethod>(),
    channelDescription: text("channel_description"),
    deliveredByKind: text("delivered_by_kind").$type<ResultReceiptDeliveredByKind>(),
    deliveredByName: text("delivered_by_name"),
    content: jsonb("content"),
    contentSha256: text("content_sha256"),
    evidenceKind: text("evidence_kind").$type<ResultReceiptEvidenceKind>(),
    evidencePath: text("evidence_path"),
    evidenceSha256: text("evidence_sha256"),
    evidenceSizeBytes: integer("evidence_size_bytes"),
    evidenceContentType: text("evidence_content_type"),
    voidsId: uuid("voids_id"),
    voidReason: text("void_reason"),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_result_receipts_procedure",
      columns: [t.procedureId, t.orgId, t.companyId, t.employeeId],
      foreignColumns: [
        standaloneComplementaryProcedures.id,
        standaloneComplementaryProcedures.orgId,
        standaloneComplementaryProcedures.companyId,
        standaloneComplementaryProcedures.employeeId,
      ],
    }),
    unique("uq_result_receipts_id_scope").on(t.id, t.orgId, t.procedureId),
    // Correção só dentro do mesmo avulso e tenant, uma vez por registro.
    foreignKey({
      name: "fk_result_receipts_voids",
      columns: [t.voidsId, t.orgId, t.procedureId],
      foreignColumns: [t.id, t.orgId, t.procedureId],
    }),
    uniqueIndex("uq_result_receipts_voids").on(t.voidsId),
    uniqueIndex("uq_result_receipts_evidence_path").on(t.evidencePath),
    index("idx_result_receipts_procedure").on(t.orgId, t.procedureId, t.recordedAt),
    check(
      "ck_result_receipts_kind",
      sql`${t.kind} in ('delivered','physical_copy_requested','voided')`,
    ),
    // Entrega: meio, quem entregou e o retrato do recibo; cópia digital exige o canal (D1.7).
    check(
      "ck_result_receipts_delivered",
      sql`(${t.kind} = 'delivered') = (${t.method} is not null)
        and (${t.kind} = 'delivered') = (${t.deliveredByKind} is not null)
        and (${t.kind} = 'delivered') = (${t.deliveredByName} is not null)
        and (${t.kind} = 'delivered') = (${t.content} is not null)
        and (${t.content} is null) = (${t.contentSha256} is null)
        and (${t.method} is null or ${t.method} in ('physical_copy','digital_copy'))
        and (${t.deliveredByKind} is null or ${t.deliveredByKind} in ('health_team','clinic','office'))
        and (${t.deliveredByName} is null or char_length(btrim(${t.deliveredByName})) between 2 and 200)
        and (${t.contentSha256} is null or ${t.contentSha256} ~ '^[0-9a-f]{64}$')
        and (${t.method} is distinct from 'digital_copy' or char_length(btrim(coalesce(${t.channelDescription}, ''))) >= 5)
        and (${t.channelDescription} is null or ${t.method} = 'digital_copy')`,
    ),
    // Comprovante: tudo ou nada; só em entrega; tipos e hash conferidos.
    check(
      "ck_result_receipts_evidence",
      sql`((${t.evidenceKind} is null) = (${t.evidencePath} is null)
          and (${t.evidencePath} is null) = (${t.evidenceSha256} is null)
          and (${t.evidencePath} is null) = (${t.evidenceSizeBytes} is null)
          and (${t.evidencePath} is null) = (${t.evidenceContentType} is null))
        and (${t.evidenceKind} is null or (${t.kind} = 'delivered' and ${t.evidenceKind} in ('signed_receipt','channel_confirmation')))
        and (${t.evidenceSha256} is null or ${t.evidenceSha256} ~ '^[0-9a-f]{64}$')
        and (${t.evidenceSizeBytes} is null or ${t.evidenceSizeBytes} > 0)
        and (${t.evidenceContentType} is null or ${t.evidenceContentType} in ('application/pdf','image/jpeg','image/png'))`,
    ),
    // Correção: só o evento `voided` aponta outro registro, sempre com motivo.
    check(
      "ck_result_receipts_void",
      sql`(${t.kind} = 'voided') = (${t.voidsId} is not null)
        and (${t.voidsId} is null) = (${t.voidReason} is null)
        and (${t.voidReason} is null or char_length(btrim(${t.voidReason})) between 10 and 1000)
        and (${t.voidsId} is null or ${t.voidsId} <> ${t.id})`,
    ),
    pgPolicy("complementary_result_receipts_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("complementary_result_receipts_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Equipe do escritório como autora; avulso do mesmo trabalhador e empresa e NÃO anulado;
    // entrega só com resultado disponível (D1.3); correção só de registro do mesmo avulso que
    // não seja outra correção.
    pgPolicy("complementary_result_receipts_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = ${actorSetting}
        and ${officeStaffActor(t.orgId)}
        and exists (select 1 from public.standalone_complementary_procedures p
          where p.id = ${t.procedureId} and p.org_id = ${t.orgId} and p.company_id = ${t.companyId}
            and p.employee_id = ${t.employeeId} and p.annulled_at is null
            and (${t.kind} <> 'delivered' or p.result_status = 'available'))
        and (${t.kind} <> 'voided' or exists (select 1 from public.complementary_result_receipts r
          where r.id = ${t.voidsId} and r.org_id = ${t.orgId} and r.procedure_id = ${t.procedureId}
            and r.kind <> 'voided'))`,
    }),
  ],
).enableRLS();

export type ComplementaryResultReceipt = InferSelectModel<
  typeof complementaryResultReceipts
>;
