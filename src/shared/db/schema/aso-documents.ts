import { sql, type InferSelectModel } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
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
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import { healthExams } from "./health-exams";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;

/**
 * Prévias arquivadas do ASO (NOB-152). Cada versão é um arquivo imutável: conteúdo JSON com hash
 * SHA-256, montado só com os dados do exame realmente cadastrados (NR-7 7.5.19.1). Só existe o
 * status `preview`: emitir o ASO exige a assinatura do médico examinador por mecanismo
 * verificável (MED-12), que ainda não existe — o CHECK impede gravar outro status. Sem UPDATE nem
 * DELETE para o `app_runtime`; a FK para o exame não cascateia, então o histórico não some junto
 * com o exame ou o funcionário.
 */
export const asoDocuments = pgTable(
  "aso_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    version: integer("version").notNull(),
    status: text("status").notNull().default("preview"),
    content: jsonb("content").notNull(),
    contentSha256: text("content_sha256").notNull(),
    generatedBy: text("generated_by").notNull(),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("uq_aso_documents_version").on(t.orgId, t.healthExamId, t.version),
    // Nome explícito na 0108 (RESTRICT): o gerado passava de 63 caracteres em outras tabelas.
    foreignKey({
      name: "fk_aso_documents_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }),
    index("idx_aso_documents_exam").on(t.orgId, t.healthExamId, t.version),
    check("ck_aso_documents_status", sql`${t.status} = 'preview'`),
    check("ck_aso_documents_version", sql`${t.version} > 0`),
    check("ck_aso_documents_hash", sql`${t.contentSha256} ~ '^[0-9a-f]{64}$'`),
    pgPolicy("aso_documents_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("aso_documents_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // A prévia só nasce de exame com médico examinador, com o ator como autor.
    pgPolicy("aso_documents_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.generatedBy} = current_setting('app.current_actor', true) and exists (select 1 from public.health_exams h where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.company_id = ${t.companyId} and h.doctor_id is not null)`,
    }),
  ],
).enableRLS();

export type AsoDocument = InferSelectModel<typeof asoDocuments>;

/**
 * Confirmação de apto/inapto pelo médico examinador (NOB-152, MED-01, MED-10). Exigida quando o
 * exame registra "apto com restrição": a NR-7 7.5.19.1 e pede apto ou inapto e o sistema não
 * converte a conclusão. Só a conta vinculada (NOB-149) ao médico examinador do exame confirma, e só
 * enquanto o registro do exame continua "apto com restrição". O registro original não é alterado.
 * Só inclusão: a confirmação vigente é a mais recente que ainda corresponde ao exame.
 */
export const asoExaminerConclusions = pgTable(
  "aso_examiner_conclusions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    conclusion: text("conclusion").$type<"fit" | "unfit">().notNull(),
    recordedAptitude: text("recorded_aptitude").notNull(),
    // Proveniência: sem FK, para a confirmação sobreviver a mudanças no cadastro do médico.
    examinerMedicoId: uuid("examiner_medico_id").notNull(),
    confirmedBy: text("confirmed_by").notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Nome explícito na 0108 (RESTRICT): o gerado tinha 65 caracteres e o Postgres o truncava.
    foreignKey({
      name: "fk_aso_examiner_conclusions_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }),
    index("idx_aso_examiner_conclusions_exam").on(t.orgId, t.healthExamId, t.confirmedAt),
    check("ck_aso_examiner_conclusions_value", sql`${t.conclusion} in ('fit','unfit')`),
    check(
      "ck_aso_examiner_conclusions_recorded",
      sql`${t.recordedAptitude} = 'fit_with_restrictions'`,
    ),
    pgPolicy("aso_examiner_conclusions_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("aso_examiner_conclusions_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Só a conta vinculada ao médico examinador do exame, enquanto o exame registra
    // "apto com restrição"; o papel no escritório não substitui o vínculo.
    pgPolicy("aso_examiner_conclusions_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      // NOB-158: examinador com identidade verificada (função central).
      withCheck: sql`${t.confirmedBy} = current_setting('app.current_actor', true) and exists (select 1 from public.health_exams h
        where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.company_id = ${t.companyId}
          and h.doctor_id = ${t.examinerMedicoId} and h.aptitude::text = ${t.recordedAptitude}
          and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id)))`,
    }),
  ],
).enableRLS();

export type AsoExaminerConclusion = InferSelectModel<typeof asoExaminerConclusions>;

/**
 * Motivo da dispensa de complementar previsto (NOB-110, questionário 2026 P3). Desde a 0101 só
 * `normative_exception` é aceito em nova dispensa (gatilho); `not_required_on_occasion` fica só no
 * histórico, sem efeito.
 */
export type AsoWaiverReasonCategory = "not_required_on_occasion" | "normative_exception";
/** Quem dispensou: o médico examinador do exame ou o coordenador do PCMSO em vigor hoje. */
export type AsoWaiverAuthorBasis = "examiner" | "coordinator";

/**
 * Dispensa fundamentada de exame complementar previsto no plano aprovado (NOB-110). Sem ela (ou
 * realização/aproveitamento), o ASO fica pendente. Só médico (CRM) com acesso clínico efetivo e
 * identidade verificada: o examinador do exame ou o coordenador do PCMSO com designação em vigor
 * hoje na empresa do exame. Papel no escritório não substitui (psicólogo, owner e equipe não
 * dispensam). Só inclusão: a revogação é uma nova linha (`revoked`) que aponta a dispensa; nada é
 * alterado ou apagado. A justificativa não vai para o ASO.
 */
export const asoProcedureWaivers = pgTable(
  "aso_procedure_waivers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    action: text("action").$type<"waived" | "revoked">().notNull(),
    procedureCode: text("procedure_code").notNull(),
    otherDescription: text("other_description"),
    reasonCategory: text("reason_category").$type<AsoWaiverReasonCategory>(),
    // 0101: exceção da NR-7 da lista fechada (`NORMATIVE_EXCEPTIONS`); nula nas dispensas
    // anteriores à revisão clínica (sem efeito) e nas revogações.
    normativeRef: text("normative_ref"),
    justification: text("justification").notNull(),
    revokesId: uuid("revokes_id"),
    // Proveniência: sem FK, para a autoria sobreviver a mudanças no cadastro do médico.
    authorMedicoId: uuid("author_medico_id").notNull(),
    authorBasis: text("author_basis").$type<AsoWaiverAuthorBasis>().notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_aso_procedure_waivers_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_aso_procedure_waivers_exam",
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }),
    // Revogação só dentro do mesmo exame e tenant (FK composta), uma vez por dispensa.
    uniqueIndex("uq_aso_procedure_waivers_id_scope").on(t.id, t.orgId, t.healthExamId),
    foreignKey({
      name: "fk_aso_procedure_waivers_revokes",
      columns: [t.revokesId, t.orgId, t.healthExamId],
      foreignColumns: [t.id, t.orgId, t.healthExamId],
    }),
    uniqueIndex("uq_aso_procedure_waivers_revokes").on(t.revokesId),
    index("idx_aso_procedure_waivers_exam").on(t.orgId, t.healthExamId, t.recordedAt),
    check("ck_aso_procedure_waivers_action", sql`${t.action} in ('waived','revoked')`),
    check("ck_aso_procedure_waivers_code", sql`${t.procedureCode} ~ '^[0-9]{4}$'`),
    check(
      "ck_aso_procedure_waivers_other",
      sql`(${t.procedureCode} = '9999') = (${t.otherDescription} is not null)`,
    ),
    check(
      "ck_aso_procedure_waivers_reason",
      sql`(${t.action} = 'waived') = (${t.revokesId} is null)
        and (${t.action} = 'waived') = (${t.reasonCategory} is not null)
        and (${t.reasonCategory} is null or ${t.reasonCategory} in ('not_required_on_occasion','normative_exception'))
        and (${t.revokesId} is null or ${t.revokesId} <> ${t.id})`,
    ),
    check(
      "ck_aso_procedure_waivers_justification",
      sql`char_length(btrim(${t.justification})) >= 15`,
    ),
    check(
      "ck_aso_procedure_waivers_basis",
      sql`${t.authorBasis} in ('examiner','coordinator')`,
    ),
    check(
      "ck_aso_procedure_waivers_normative_ref",
      sql`${t.normativeRef} is null or (${t.action} = 'waived' and ${t.reasonCategory} = 'normative_exception' and ${t.normativeRef} ~ '^nr7_[a-z0-9_]+$')`,
    ),
    pgPolicy("aso_procedure_waivers_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("aso_procedure_waivers_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Só médico (CRM) com acesso clínico efetivo (identidade verificada, NOB-158). Dispensa nova:
    // só o coordenador do PCMSO em vigor hoje na empresa do exame (0101; NR-7 7.5.4 d — o
    // examinador segue o PCMSO). Revogação: examinador ou coordenador, como antes. A revogação
    // aponta uma dispensa do mesmo exame (FK composta) e do mesmo procedimento (gatilho da 0097: a
    // policy não pode consultar a própria tabela, o Postgres recusa por recursão); a exceção
    // normativa e o resultado pendente são conferidos no gatilho da 0101.
    pgPolicy("aso_procedure_waivers_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = current_setting('app.current_actor', true)
        and exists (select 1 from public.medicos m where m.id = ${t.authorMedicoId} and m.org_id = ${t.orgId} and m.profession = 'physician')
        and ${t.authorMedicoId} in (select public.actor_clinical_medico_ids(${t.orgId}))
        and (${t.action} = 'revoked' or ${t.authorBasis} = 'coordinator')
        and exists (select 1 from public.health_exams h where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.company_id = ${t.companyId}
          and ((${t.authorBasis} = 'examiner' and h.doctor_id = ${t.authorMedicoId})
            or (${t.authorBasis} = 'coordinator' and exists (select 1 from public.pcmso_coordinator_assignments a
              where a.org_id = h.org_id and a.company_id = h.company_id and a.medico_id = ${t.authorMedicoId}
                and ${coordinatorAssignmentInForceToday("a")}))))`,
    }),
  ],
).enableRLS();

export type AsoProcedureWaiver = InferSelectModel<typeof asoProcedureWaivers>;

/**
 * Aceite de aproveitamento de complementar anterior no admissional (NR-7 7.5.17, "a critério do
 * médico responsável"; 0101). Nunca automático: só o médico responsável pelo PCMSO em vigor hoje
 * na empresa do exame, pela conta vinculada e com identidade verificada, aceita — com
 * justificativa — um complementar de OUTRO exame do mesmo trabalhador, na MESMA empresa (MED-07,
 * decisão do produto), do mesmo procedimento, com resultado disponível, feito nos 90 dias
 * anteriores ao admissional. Só inclusão: a revogação é uma nova linha que aponta o aceite.
 * `source_procedure_id` não tem FK (a linha pode ser corrigida/excluída depois): a regra é conferida
 * na inclusão (policy) e de novo na leitura (sem a linha de origem válida, o aceite não atende).
 */
export const asoProcedureReuses = pgTable(
  "aso_procedure_reuses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    action: text("action").$type<"accepted" | "revoked">().notNull(),
    sourceProcedureId: uuid("source_procedure_id").notNull(),
    procedureCode: text("procedure_code").notNull(),
    otherDescription: text("other_description"),
    justification: text("justification").notNull(),
    revokesId: uuid("revokes_id"),
    // Proveniência: sem FK, para a autoria sobreviver a mudanças no cadastro do médico.
    authorMedicoId: uuid("author_medico_id").notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_aso_procedure_reuses_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_aso_procedure_reuses_exam",
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }),
    uniqueIndex("uq_aso_procedure_reuses_id_scope").on(t.id, t.orgId, t.healthExamId),
    foreignKey({
      name: "fk_aso_procedure_reuses_revokes",
      columns: [t.revokesId, t.orgId, t.healthExamId],
      foreignColumns: [t.id, t.orgId, t.healthExamId],
    }),
    uniqueIndex("uq_aso_procedure_reuses_revokes").on(t.revokesId),
    index("idx_aso_procedure_reuses_exam").on(t.orgId, t.healthExamId, t.recordedAt),
    check("ck_aso_procedure_reuses_action", sql`${t.action} in ('accepted','revoked')`),
    check(
      "ck_aso_procedure_reuses_revokes",
      sql`(${t.action} = 'accepted') = (${t.revokesId} is null) and (${t.revokesId} is null or ${t.revokesId} <> ${t.id})`,
    ),
    check("ck_aso_procedure_reuses_code", sql`${t.procedureCode} ~ '^[0-9]{4}$'`),
    check(
      "ck_aso_procedure_reuses_other",
      sql`(${t.procedureCode} = '9999') = (${t.otherDescription} is not null)`,
    ),
    check(
      "ck_aso_procedure_reuses_justification",
      sql`char_length(btrim(${t.justification})) >= 15`,
    ),
    pgPolicy("aso_procedure_reuses_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("aso_procedure_reuses_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Só o coordenador do PCMSO em vigor hoje (médico, vinculado e verificado). O aceite confere a
    // origem: admissional, outro exame do mesmo trabalhador, mesma empresa, mesmo procedimento,
    // resultado disponível, nos 90 dias anteriores. A revogação aponta um aceite do mesmo exame e
    // procedimento (gatilho: a policy não consulta a própria tabela).
    pgPolicy("aso_procedure_reuses_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = current_setting('app.current_actor', true)
        and exists (select 1 from public.medicos m where m.id = ${t.authorMedicoId} and m.org_id = ${t.orgId} and m.profession = 'physician')
        and ${t.authorMedicoId} in (select public.actor_clinical_medico_ids(${t.orgId}))
        and exists (select 1 from public.health_exams h where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.company_id = ${t.companyId}
          and exists (select 1 from public.pcmso_coordinator_assignments a
            where a.org_id = h.org_id and a.company_id = h.company_id and a.medico_id = ${t.authorMedicoId}
              and ${coordinatorAssignmentInForceToday("a")})
          and (${t.action} = 'revoked' or (h.exam_type = 'admissional' and exists (select 1 from public.health_exam_procedures p
            join public.health_exams src on src.id = p.health_exam_id and src.org_id = p.org_id
            where p.id = ${t.sourceProcedureId} and p.org_id = ${t.orgId} and p.company_id = ${t.companyId}
              and src.employee_id = h.employee_id and p.health_exam_id <> h.id
              and p.procedure_code = ${t.procedureCode} and p.other_description is not distinct from ${t.otherDescription}
              and p.result_status = 'available'
              and p.performed_at <= h.performed_at and p.performed_at >= h.performed_at - 90))))`,
    }),
  ],
).enableRLS();

export type AsoProcedureReuse = InferSelectModel<typeof asoProcedureReuses>;

/** Método de assinatura do ASO arquivado (MED-12). O sistema não assina: registra como foi assinado. */
export type AsoSignatureMethod = "icp_brasil" | "electronic" | "handwritten";
/** Fluxo A (examinador do exame, a partir da prévia) ou fluxo B (clínica externa) (MED-01). */
export type AsoSignedOrigin = "examiner" | "external_clinic";

/**
 * ASO assinado arquivado (NOB-163; MED-01, MED-11, MED-12; NR-7 7.5.19.1 "g"). É o ASO oficial:
 * o PDF assinado pelo médico examinador, guardado com SHA-256 calculado no servidor e no bucket
 * privado do tenant. O sistema não assina e não presume assinatura: a conferência é obrigatória
 * (referência do validador para ICP-Brasil/plataforma; guarda do original físico para assinatura
 * manual). Correção = nova linha que substitui a anterior, com motivo; nada é alterado ou apagado.
 */
export const asoSignedDocuments = pgTable(
  "aso_signed_documents",
  {
    id: uuid("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    origin: text("origin").$type<AsoSignedOrigin>().notNull(),
    previewDocumentId: uuid("preview_document_id"),
    signatureMethod: text("signature_method").$type<AsoSignatureMethod>().notNull(),
    verificationReference: text("verification_reference").notNull(),
    signerName: text("signer_name").notNull(),
    signerRegistration: text("signer_registration").notNull(),
    signerUf: text("signer_uf").notNull(),
    conclusion: text("conclusion").$type<"fit" | "unfit">().notNull(),
    signedOn: date("signed_on").notNull(),
    storagePath: text("storage_path").notNull(),
    fileSha256: text("file_sha256").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    replacesId: uuid("replaces_id"),
    replaceReason: text("replace_reason"),
    registeredBy: text("registered_by").notNull(),
    registeredAt: timestamp("registered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Fluxo B (NOB-163, P4): os 6 campos como impressos no documento externo, conferidos com o
    // exame no registro (o examinador são as colunas `signer_*`). CPF e CNPJ só dígitos. Nulos no
    // fluxo A e no legado do fluxo B (registrado antes da 0098); obrigatórios no fluxo B novo
    // (gatilho da 0098).
    docWorkerName: text("doc_worker_name"),
    docWorkerCpf: text("doc_worker_cpf"),
    docCompanyCnpj: text("doc_company_cnpj"),
    /**
     * NOB-110 (F6c1, 0120): tipo da inscrição da empresa conferida no documento externo (`cnpj` ou
     * `caepf`, a escolhida no cadastro). `doc_company_cnpj` guarda o número desse tipo. Legado nulo =
     * `cnpj`. Só com os campos do documento. **Registro histórico**: diz em que inscrição o número
     * impresso foi conferido e rotula o documento na tela ("CAEPF"/"CNPJ" do documento). A
     * reconferência (desatualização, S-2220) usa a inscrição ATUAL da empresa, como na troca de
     * número: mudou a identidade da empresa, o documento é reconferido e fica desatualizado.
     */
    docCompanyRegistrationType: text("doc_company_registration_type").$type<
      "cnpj" | "caepf"
    >(),
    docExamType: text("doc_exam_type"),
    docExamDate: date("doc_exam_date"),
    // Fluxo B (NOB-110, NR-7 7.5.19.2): aptidões para atividades específicas como impressas no
    // documento externo (`[{activityCode, result}]`). Nulo no fluxo A e no fluxo B anterior à 0104.
    docSpecificAptitudes: jsonb("doc_specific_aptitudes").$type<
      { activityCode: string; result: "fit" | "unfit" }[]
    >(),
    // Pendência clínica apurada no registro — desde a 0101, só complementar com resultado
    // ALTERADO ou SEM INTERPRETAÇÃO (antes: conclusão × aptidão do exame, hoje bloqueio de
    // cadastro): o ASO só é efetivo depois da liberação clínica pelo coordenador do PCMSO ou da
    // avaliação registrada pelo próprio examinador-coordenador (`aso_external_releases`).
    clinicalReleaseRequired: boolean("clinical_release_required")
      .notNull()
      .default(false),
    clinicalPendencies: jsonb("clinical_pendencies"),
    /**
     * NOB-110 (revisão integrada A3, 0106): impressão digital dos fatos INTRÍNSECOS do exame no
     * registro do ASO do fluxo A (`aso_exam_intrinsic_fingerprint`: tipo, data, modalidade,
     * examinador, aptidão, conclusões do examinador, aptidões específicas, complementares com
     * situação e interpretação, aproveitamentos). Gravada pelo banco (gatilho
     * `aso_signed_exam_fingerprint`), nunca pelo cliente; fluxo B: NULL. A entrega (disponibilizar)
     * exige a de hoje igual; riscos do PGR, GES/função atuais, dados da empresa e itens do plano não
     * entram (não impedem entregar um ASO histórico). Linhas anteriores: preenchidas na 0106.
     */
    examFingerprint: text("exam_fingerprint"),
    /**
     * NOB-110 (auditoria M-02, 0107): versão da regra da impressão digital gravada. NULL = v1 (até a
     * 0106, DateStyle fixado na função pela 0107, sem recálculo); 2 = v2 (`aso_exam_intrinsic_
     * fingerprint_v2`, independente da sessão). A comparação usa a regra da versão gravada
     * (`aso_exam_intrinsic_fingerprint_at`). Gravada pelo banco, nunca pelo cliente.
     */
    examFingerprintVersion: smallint("exam_fingerprint_version"),
  },
  (t) => [
    foreignKey({
      name: "fk_aso_signed_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_aso_signed_exam",
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }),
    foreignKey({
      name: "fk_aso_signed_preview",
      columns: [t.previewDocumentId],
      foreignColumns: [asoDocuments.id],
    }),
    // Substituição só dentro do mesmo exame e tenant (FK composta; sem consulta recursiva na policy).
    uniqueIndex("uq_aso_signed_id_scope").on(t.id, t.orgId, t.healthExamId),
    foreignKey({
      name: "fk_aso_signed_replaces",
      columns: [t.replacesId, t.orgId, t.healthExamId],
      foreignColumns: [t.id, t.orgId, t.healthExamId],
    }),
    uniqueIndex("uq_aso_signed_replaces").on(t.replacesId),
    uniqueIndex("uq_aso_signed_storage_path").on(t.storagePath),
    index("idx_aso_signed_exam").on(t.orgId, t.healthExamId, t.registeredAt),
    check("ck_aso_signed_origin", sql`${t.origin} in ('examiner','external_clinic')`),
    check(
      "ck_aso_signed_preview",
      sql`(${t.origin} = 'examiner') = (${t.previewDocumentId} is not null)`,
    ),
    check(
      "ck_aso_signed_method",
      sql`${t.signatureMethod} in ('icp_brasil','electronic','handwritten')`,
    ),
    check(
      "ck_aso_signed_verification",
      sql`char_length(btrim(${t.verificationReference})) >= 5`,
    ),
    check("ck_aso_signed_conclusion", sql`${t.conclusion} in ('fit','unfit')`),
    check("ck_aso_signed_uf", sql`${t.signerUf} ~ '^[A-Z]{2}$'`),
    check(
      "ck_aso_signed_signer",
      sql`btrim(${t.signerName}) <> '' and btrim(${t.signerRegistration}) <> ''`,
    ),
    check("ck_aso_signed_hash", sql`${t.fileSha256} ~ '^[0-9a-f]{64}$'`),
    check("ck_aso_signed_size", sql`${t.sizeBytes} > 0`),
    check(
      "ck_aso_signed_replace",
      sql`(${t.replacesId} is null) = (${t.replaceReason} is null) and (${t.replaceReason} is null or char_length(btrim(${t.replaceReason})) >= 10)`,
    ),
    check(
      "ck_aso_signed_not_self",
      sql`${t.replacesId} is null or ${t.replacesId} <> ${t.id}`,
    ),
    // Campos do documento externo: só no fluxo B, todos ou nenhum (legado), CPF em dígitos. CNPJ
    // numérico ou alfanumérico (12 letras/números + 2 dígitos verificadores; §13, 0124) ou CAEPF.
    check(
      "ck_aso_signed_external_doc",
      sql`(${t.origin} = 'external_clinic' or ${t.docWorkerName} is null)
        and (${t.docWorkerName} is null) = (${t.docWorkerCpf} is null)
        and (${t.docWorkerName} is null) = (${t.docCompanyCnpj} is null)
        and (${t.docWorkerName} is null) = (${t.docExamType} is null)
        and (${t.docWorkerName} is null) = (${t.docExamDate} is null)
        and (${t.docWorkerName} is null or char_length(btrim(${t.docWorkerName})) > 0)
        and (${t.docWorkerCpf} is null or ${t.docWorkerCpf} ~ '^[0-9]{11}$')
        and (${t.docCompanyCnpj} is null or ${t.docCompanyCnpj} ~ '^[A-Z0-9]{12}[0-9]{2}$')
        and (${t.docExamType} is null or ${t.docExamType} in ('admissional','periodic','change_of_function','return_to_work','dismissal'))`,
    ),
    check(
      "ck_aso_signed_doc_registration_type",
      sql`${t.docCompanyRegistrationType} is null or (${t.docCompanyRegistrationType} in ('cnpj', 'caepf') and ${t.docWorkerName} is not null)`,
    ),
    check(
      "ck_aso_signed_fingerprint_version",
      sql`${t.examFingerprintVersion} is null or (${t.examFingerprintVersion} = 2 and ${t.examFingerprint} is not null)`,
    ),
    check(
      "ck_aso_signed_doc_specific_aptitudes",
      sql`${t.docSpecificAptitudes} is null or (${t.origin} = 'external_clinic' and ${t.docWorkerName} is not null and jsonb_typeof(${t.docSpecificAptitudes}) = 'array')`,
    ),
    // Pendência clínica só em ASO externo conferido, sempre com a lista apurada.
    check(
      "ck_aso_signed_clinical_release",
      sql`${t.clinicalReleaseRequired} = (${t.clinicalPendencies} is not null)
        and (not ${t.clinicalReleaseRequired} or (${t.docWorkerName} is not null
          and jsonb_typeof(${t.clinicalPendencies}) = 'array' and jsonb_array_length(${t.clinicalPendencies}) > 0))`,
    ),
    pgPolicy("aso_signed_documents_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("aso_signed_documents_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Fluxo A: só o examinador do exame com identidade verificada, CRM/UF do cadastro dele e prévia
    // do mesmo exame. Fluxo B: só a equipe do escritório. Substituição: garantida pela FK composta.
    pgPolicy("aso_signed_documents_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.registeredBy} = current_setting('app.current_actor', true)
        and exists (select 1 from public.health_exams h where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.company_id = ${t.companyId})
        and (
          (${t.origin} = 'examiner'
            and exists (select 1 from public.health_exams h join public.medicos m on m.id = h.doctor_id and m.org_id = h.org_id
              where h.id = ${t.healthExamId} and h.org_id = ${t.orgId}
                and m.crm = ${t.signerRegistration} and m.registration_uf = ${t.signerUf}
                and h.doctor_id in (select public.actor_clinical_medico_ids(h.org_id)))
            and exists (select 1 from public.aso_documents d where d.id = ${t.previewDocumentId} and d.org_id = ${t.orgId} and d.health_exam_id = ${t.healthExamId}))
          or (${t.origin} = 'external_clinic'
            and exists (select 1 from public.org_memberships om where om.org_id = ${t.orgId}
              and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member')))
        )`,
    }),
  ],
).enableRLS();

export type AsoSignedDocument = InferSelectModel<typeof asoSignedDocuments>;

export type AsoDeliveryKind =
  | "made_available"
  | "physical_copy_requested"
  | "voided"
  | "evidence_reviewed";
export type AsoEvidenceReviewMethod = "documentary" | "signature_witnessed";
export type AsoEvidenceReviewResult = "confirmed" | "rejected";
export type AsoDeliveryMethod = "physical_copy" | "digital_copy";
export type AsoDeliveryEvidenceKind = "signed_receipt" | "channel_confirmation";

/**
 * Disponibilização e entrega do ASO ao trabalhador (NOB-165; MED-13; NR-7 7.5.19). Eventos só de
 * inclusão, ligados a um ASO **assinado** específico (nunca a prévia), com o SHA-256 dele:
 * - `made_available`: o escritório registra a entrega (via física ou cópia digital por canal
 *   informado), com referência da evidência. Com comprovante anexado (PDF/imagem, íntegro), a
 *   disponibilização fica comprovada; só o recibo assinado pelo trabalhador comprova a ciência;
 * - `physical_copy_requested`: o trabalhador pediu a via física (7.5.19, fornecimento quando
 *   solicitado);
 * - `voided`: correção de um registro anterior, com motivo; nada é alterado ou apagado.
 * A entrega de uma versão substituída não vale para a nova (o vínculo é com o documento).
 */
export const asoDeliveries = pgTable(
  "aso_deliveries",
  {
    id: uuid("id").primaryKey(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    signedDocumentId: uuid("signed_document_id").notNull(),
    documentSha256: text("document_sha256").notNull(),
    kind: text("kind").$type<AsoDeliveryKind>().notNull(),
    method: text("method").$type<AsoDeliveryMethod>(),
    channelDescription: text("channel_description"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    evidenceReference: text("evidence_reference"),
    evidenceKind: text("evidence_kind").$type<AsoDeliveryEvidenceKind>(),
    evidencePath: text("evidence_path"),
    evidenceSha256: text("evidence_sha256"),
    evidenceSizeBytes: integer("evidence_size_bytes"),
    evidenceContentType: text("evidence_content_type"),
    voidsId: uuid("voids_id"),
    voidReason: text("void_reason"),
    // NOB-167: conferência humana do comprovante (evento `evidence_reviewed`), ligada ao arquivo
    // e ao hash conferidos. O revisor é o ator da sessão (`recorded_by`).
    reviewsId: uuid("reviews_id"),
    reviewedEvidenceSha256: text("reviewed_evidence_sha256"),
    reviewedEvidenceKind: text("reviewed_evidence_kind").$type<AsoDeliveryEvidenceKind>(),
    reviewMethod: text("review_method").$type<AsoEvidenceReviewMethod>(),
    reviewResult: text("review_result").$type<AsoEvidenceReviewResult>(),
    reviewReference: text("review_reference"),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "fk_aso_deliveries_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_aso_deliveries_exam",
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }),
    foreignKey({
      name: "fk_aso_deliveries_signed",
      columns: [t.signedDocumentId, t.orgId, t.healthExamId],
      foreignColumns: [
        asoSignedDocuments.id,
        asoSignedDocuments.orgId,
        asoSignedDocuments.healthExamId,
      ],
    }),
    uniqueIndex("uq_aso_deliveries_id_scope").on(t.id, t.orgId, t.healthExamId),
    foreignKey({
      name: "fk_aso_deliveries_voids",
      columns: [t.voidsId, t.orgId, t.healthExamId],
      foreignColumns: [t.id, t.orgId, t.healthExamId],
    }),
    uniqueIndex("uq_aso_deliveries_voids").on(t.voidsId),
    // Alvo da FK da conferência: o mesmo arquivo (hash) e tipo de comprovante, no mesmo exame.
    uniqueIndex("uq_aso_deliveries_evidence_scope").on(
      t.id,
      t.orgId,
      t.healthExamId,
      t.evidenceSha256,
      t.evidenceKind,
    ),
    foreignKey({
      name: "fk_aso_deliveries_reviews",
      columns: [
        t.reviewsId,
        t.orgId,
        t.healthExamId,
        t.reviewedEvidenceSha256,
        t.reviewedEvidenceKind,
      ],
      foreignColumns: [t.id, t.orgId, t.healthExamId, t.evidenceSha256, t.evidenceKind],
    }),
    // Uma conferência por comprovante (duplicata indevida é recusada).
    uniqueIndex("uq_aso_deliveries_reviews").on(t.reviewsId),
    uniqueIndex("uq_aso_deliveries_evidence_path").on(t.evidencePath),
    index("idx_aso_deliveries_exam").on(t.orgId, t.healthExamId, t.recordedAt),
    check(
      "ck_aso_deliveries_kind",
      sql`${t.kind} in ('made_available','physical_copy_requested','voided','evidence_reviewed')`,
    ),
    check("ck_aso_deliveries_hash", sql`${t.documentSha256} ~ '^[0-9a-f]{64}$'`),
    // Entrega: método e referência da evidência obrigatórios; cópia digital exige o canal.
    check(
      "ck_aso_deliveries_made_available",
      sql`(${t.kind} = 'made_available') = (${t.method} is not null)
        and (${t.method} is null or ${t.method} in ('physical_copy','digital_copy'))
        and (${t.kind} <> 'made_available' or char_length(btrim(coalesce(${t.evidenceReference}, ''))) >= 5)
        and (${t.method} is distinct from 'digital_copy' or char_length(btrim(coalesce(${t.channelDescription}, ''))) >= 5)`,
    ),
    // Comprovante: tudo ou nada; só em entrega; tipos e hash conferidos.
    check(
      "ck_aso_deliveries_evidence",
      sql`((${t.evidenceKind} is null) = (${t.evidencePath} is null)
          and (${t.evidencePath} is null) = (${t.evidenceSha256} is null)
          and (${t.evidencePath} is null) = (${t.evidenceSizeBytes} is null)
          and (${t.evidencePath} is null) = (${t.evidenceContentType} is null))
        and (${t.evidenceKind} is null or (${t.kind} = 'made_available' and ${t.evidenceKind} in ('signed_receipt','channel_confirmation')))
        and (${t.evidenceSha256} is null or ${t.evidenceSha256} ~ '^[0-9a-f]{64}$')
        and (${t.evidenceSizeBytes} is null or ${t.evidenceSizeBytes} > 0)
        and (${t.evidenceContentType} is null or ${t.evidenceContentType} in ('application/pdf','image/jpeg','image/png'))`,
    ),
    // Correção: só o evento `voided` aponta outro registro, sempre com motivo.
    check(
      "ck_aso_deliveries_void",
      sql`(${t.kind} = 'voided') = (${t.voidsId} is not null)
        and (${t.voidsId} is null) = (${t.voidReason} is null)
        and (${t.voidReason} is null or char_length(btrim(${t.voidReason})) >= 10)
        and (${t.voidsId} is null or ${t.voidsId} <> ${t.id})`,
    ),
    // Conferência: todos os campos juntos, só no evento `evidence_reviewed`; "assinatura presenciada"
    // só para recibo assinado pelo trabalhador.
    check(
      "ck_aso_deliveries_review",
      sql`(${t.kind} = 'evidence_reviewed') = (${t.reviewsId} is not null)
        and (${t.reviewsId} is null) = (${t.reviewedEvidenceSha256} is null)
        and (${t.reviewsId} is null) = (${t.reviewedEvidenceKind} is null)
        and (${t.reviewsId} is null) = (${t.reviewMethod} is null)
        and (${t.reviewsId} is null) = (${t.reviewResult} is null)
        and (${t.reviewsId} is null) = (${t.reviewReference} is null)
        and (${t.reviewMethod} is null or ${t.reviewMethod} in ('documentary','signature_witnessed'))
        and (${t.reviewResult} is null or ${t.reviewResult} in ('confirmed','rejected'))
        and (${t.reviewReference} is null or char_length(btrim(${t.reviewReference})) >= 5)
        and (${t.reviewMethod} is distinct from 'signature_witnessed' or ${t.reviewedEvidenceKind} = 'signed_receipt')
        and (${t.reviewsId} is null or ${t.reviewsId} <> ${t.id})`,
    ),
    pgPolicy("aso_deliveries_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("aso_deliveries_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Equipe do escritório, como ator; trabalhador do exame; documento assinado do exame com o
    // mesmo hash; entrega e pedido só para o documento vigente (não substituído); entrega só de
    // ASO efetivo (pendência clínica do ASO externo liberada, NOB-163 P4; desde a 0101 também a
    // revisão clínica derivada: complementar alterado ou sem interpretação depois do registro;
    // e nunca com resultado pendente no exame ou no aproveitado, mesmo com liberação).
    // NOB-110 (auditoria C-03/C-11, 0107): só fatos do PRÓPRIO exame — o plano e o GES de hoje nunca
    // entram (são conferidos no registro e na liberação). A disponibilização do fluxo B confere
    // também o nome normalizado e as aptidões específicas (`aso_external_doc_diverges`) e, no
    // legado, conclusão × apto/inapto: o SQL direto do app_runtime não aceita o que o app recusa.
    // NOB-110 (auditoria C-10, 0107): a v2 da impressão inclui dispensas e revogações; no ASO v1
    // (sem versão), que não as cobria, dispensa ou revogação registrada depois do registro do ASO
    // impede disponibilizar — sem alterar o documento nem a impressão histórica.
    // NOB-110 (auditoria C-04, 0107): o PEDIDO de via física é sempre registrado (documento vigente,
    // trabalhador e hash conferidos), mesmo com pendência ou divergência; as condições de eficácia
    // valem só para disponibilizar (`made_available`).
    pgPolicy("aso_deliveries_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = current_setting('app.current_actor', true)
        and exists (select 1 from public.org_memberships om where om.org_id = ${t.orgId}
          and om.user_id = current_setting('app.current_actor', true) and om.role in ('owner','collaborator','org:admin','org:member'))
        and exists (select 1 from public.health_exams h where h.id = ${t.healthExamId} and h.org_id = ${t.orgId}
          and h.company_id = ${t.companyId} and h.employee_id = ${t.employeeId})
        and exists (select 1 from public.aso_signed_documents s where s.id = ${t.signedDocumentId} and s.org_id = ${t.orgId}
          and s.health_exam_id = ${t.healthExamId} and s.file_sha256 = ${t.documentSha256})
        and (${t.kind} = 'voided' or not exists (select 1 from public.aso_signed_documents r
          where r.org_id = ${t.orgId} and r.replaces_id = ${t.signedDocumentId}))
        and (${t.kind} <> 'made_available' or exists (select 1 from public.aso_signed_documents e
          where e.id = ${t.signedDocumentId} and e.org_id = ${t.orgId}
            and (exists (select 1 from public.aso_external_releases rl
              where rl.org_id = e.org_id and rl.signed_aso_id = e.id and rl.action = 'released'
                and not exists (select 1 from public.aso_external_releases rv
                  where rv.org_id = rl.org_id and rv.revokes_id = rl.id)
                and rl.reviewed_fingerprint = public.aso_exam_review_fingerprint(e.org_id, e.health_exam_id))
              or (not e.clinical_release_required
                and (e.origin <> 'external_clinic' or e.doc_worker_name is null
                  or not public.aso_exam_needs_clinical_review(e.org_id, e.health_exam_id))))
            and (e.origin <> 'external_clinic' or e.doc_worker_name is null
              or not public.aso_exam_has_pending_result(e.org_id, e.health_exam_id))
            and (${t.kind} <> 'made_available' or e.origin <> 'external_clinic' or e.doc_worker_name is null
              or public.aso_external_conference_problem(e.org_id, e.health_exam_id, e.company_id,
                e.doc_worker_name, e.doc_worker_cpf, e.doc_company_cnpj, e.doc_exam_type,
                e.doc_exam_date, e.signer_registration, e.signer_uf, e.conclusion) is null)
            and (${t.kind} <> 'made_available' or e.origin <> 'external_clinic' or e.doc_worker_name is null
              or not public.aso_external_doc_diverges(e.org_id, e.health_exam_id, e.doc_worker_name,
                e.doc_specific_aptitudes))
            and (${t.kind} <> 'made_available' or e.origin <> 'external_clinic' or e.doc_worker_name is not null
              or not exists (select 1 from public.health_exams hx where hx.id = e.health_exam_id
                and hx.org_id = e.org_id and hx.aptitude::text in ('fit','unfit') and hx.aptitude::text <> e.conclusion))
            and (${t.kind} <> 'made_available' or e.origin <> 'examiner'
              or not public.aso_exam_has_pending_result(e.org_id, e.health_exam_id))
            and (${t.kind} <> 'made_available' or e.origin <> 'examiner' or e.exam_fingerprint is null
              or e.exam_fingerprint = public.aso_exam_intrinsic_fingerprint_at(e.org_id, e.health_exam_id,
                e.exam_fingerprint_version))
            and (${t.kind} <> 'made_available' or e.origin <> 'examiner' or e.exam_fingerprint_version is not null
              or not exists (select 1 from public.aso_procedure_waivers w where w.org_id = e.org_id
                and w.health_exam_id = e.health_exam_id and w.recorded_at > e.registered_at))))`,
    }),
  ],
).enableRLS();

export type AsoDelivery = InferSelectModel<typeof asoDeliveries>;

export type AsoExternalReleaseAction = "released" | "revoked";
/**
 * 0101: `coordinator_release` = liberação clínica pelo coordenador (outro médico, não o
 * examinador); `examiner_attestation` = avaliação dos resultados registrada pelo PRÓPRIO médico
 * examinador signatário, que é o coordenador do PCMSO em vigor (pela conta dele). Nenhuma muda a
 * conclusão nem a autoria do documento.
 */
export type AsoExternalReleaseKind = "coordinator_release" | "examiner_attestation";

/**
 * Liberação clínica do ASO de clínica externa pelo coordenador do PCMSO (NOB-163, questionário P4).
 * Só para ASO externo conferido com pendência clínica (desde a 0101: complementar alterado ou sem
 * interpretação). Torna o ASO efetivo, mas NUNCA altera o documento assinado: signatário, conclusão
 * e autoria continuam sendo do médico examinador. Só o médico (CRM) com acesso clínico efetivo e
 * identidade verificada que é o coordenador do PCMSO em vigor hoje na empresa do exame registra;
 * owner, equipe, psicólogo e outros médicos (inclusive o examinador) não. Só inclusão: a revogação é
 * uma nova linha que aponta a liberação. Sem autoliberação: o coordenador que é o examinador do
 * exame (por `medico_id`) ou o signatário não registra `coordinator_release`; quando ele É o
 * signatário (CRM/UF), registra `examiner_attestation` (avaliação dos resultados pelo próprio
 * examinador), ato da conta dele — nunca automático.
 */
export const asoExternalReleases = pgTable(
  "aso_external_releases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    healthExamId: uuid("health_exam_id").notNull(),
    signedAsoId: uuid("signed_aso_id").notNull(),
    action: text("action").$type<AsoExternalReleaseAction>().notNull(),
    kind: text("kind")
      .$type<AsoExternalReleaseKind>()
      .notNull()
      .default("coordinator_release"),
    justification: text("justification").notNull(),
    revokesId: uuid("revokes_id"),
    // Proveniência: sem FK, para a autoria sobreviver a mudanças no cadastro do médico.
    releasedByMedicoId: uuid("released_by_medico_id").notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * 0106 (NOB-110, revisão integrada A1): impressão digital do conjunto de complementares revisado
     * na liberação (`aso_exam_review_fingerprint`: procedimentos do exame e aproveitados, com
     * situação e interpretação do resultado) que o coordenador VIU: vem do formulário (a tela a lê
     * ao abrir) e o gatilho `aso_external_releases_conference_guard` exige que seja igual à de hoje
     * (senão recusa: o estado clínico mudou desde que a tela foi aberta). A liberação só vale enquanto
     * a de hoje for igual. Revogação e liberações anteriores à 0106: NULL — nunca confere (lado
     * seguro: o coordenador libera de novo).
     */
    reviewedFingerprint: text("reviewed_fingerprint"),
  },
  (t) => [
    foreignKey({
      name: "fk_aso_external_releases_company",
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("restrict"),
    foreignKey({
      name: "fk_aso_external_releases_exam",
      columns: [t.healthExamId, t.orgId, t.companyId],
      foreignColumns: [healthExams.id, healthExams.orgId, healthExams.companyId],
    }),
    foreignKey({
      name: "fk_aso_external_releases_signed",
      columns: [t.signedAsoId, t.orgId, t.healthExamId],
      foreignColumns: [
        asoSignedDocuments.id,
        asoSignedDocuments.orgId,
        asoSignedDocuments.healthExamId,
      ],
    }),
    // Revogação só dentro do mesmo ASO assinado e tenant (FK composta), uma vez por liberação.
    uniqueIndex("uq_aso_external_releases_id_scope").on(t.id, t.orgId, t.signedAsoId),
    foreignKey({
      name: "fk_aso_external_releases_revokes",
      columns: [t.revokesId, t.orgId, t.signedAsoId],
      foreignColumns: [t.id, t.orgId, t.signedAsoId],
    }),
    uniqueIndex("uq_aso_external_releases_revokes").on(t.revokesId),
    index("idx_aso_external_releases_signed").on(t.orgId, t.signedAsoId, t.recordedAt),
    check("ck_aso_external_releases_action", sql`${t.action} in ('released','revoked')`),
    check(
      "ck_aso_external_releases_kind",
      sql`${t.kind} in ('coordinator_release','examiner_attestation')`,
    ),
    check(
      "ck_aso_external_releases_revokes",
      sql`(${t.action} = 'released') = (${t.revokesId} is null)
        and (${t.revokesId} is null or ${t.revokesId} <> ${t.id})`,
    ),
    check(
      "ck_aso_external_releases_justification",
      sql`char_length(btrim(${t.justification})) >= 15`,
    ),
    pgPolicy("aso_external_releases_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("aso_external_releases_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Só médico (CRM) com acesso clínico efetivo (identidade verificada, NOB-158) que é o
    // coordenador do PCMSO em vigor hoje na empresa do exame; o ASO é externo, conferido, com
    // pendência clínica (registrada ou derivada: complementar alterado ou sem interpretação, 0101);
    // liberação só do ASO vigente (não substituído). Por tipo (0101):
    // - `coordinator_release`: o coordenador NÃO é o examinador do exame nem o signatário (CRM/UF);
    // - `examiner_attestation`: o coordenador É o signatário do documento (CRM/UF).
    // O coordenador que é o examinador do exame mas não o signatário não registra nenhuma das duas.
    // A revogação aponta uma liberação do mesmo ASO (FK composta + gatilho da 0098: a policy não
    // consulta a própria tabela).
    pgPolicy("aso_external_releases_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.recordedBy} = current_setting('app.current_actor', true)
        and exists (select 1 from public.medicos m where m.id = ${t.releasedByMedicoId} and m.org_id = ${t.orgId} and m.profession = 'physician')
        and ${t.releasedByMedicoId} in (select public.actor_clinical_medico_ids(${t.orgId}))
        and exists (select 1 from public.pcmso_coordinator_assignments a
          where a.org_id = ${t.orgId} and a.company_id = ${t.companyId} and a.medico_id = ${t.releasedByMedicoId}
            and ${coordinatorAssignmentInForceToday("a")})
        and exists (select 1 from public.aso_signed_documents s
          where s.id = ${t.signedAsoId} and s.org_id = ${t.orgId} and s.health_exam_id = ${t.healthExamId}
            and s.company_id = ${t.companyId} and s.origin = 'external_clinic' and s.doc_worker_name is not null
            and (${t.action} = 'revoked' or s.clinical_release_required
              or public.aso_exam_needs_clinical_review(s.org_id, s.health_exam_id)))
        and (${t.action} = 'revoked' or not exists (select 1 from public.aso_signed_documents r
          where r.org_id = ${t.orgId} and r.replaces_id = ${t.signedAsoId}))
        and (${t.action} = 'revoked'
          or (${t.kind} = 'coordinator_release'
            and not exists (select 1 from public.health_exams h
              where h.id = ${t.healthExamId} and h.org_id = ${t.orgId} and h.doctor_id = ${t.releasedByMedicoId})
            and not exists (select 1 from public.aso_signed_documents sd
              join public.medicos cm on cm.id = ${t.releasedByMedicoId} and cm.org_id = sd.org_id
              where sd.id = ${t.signedAsoId} and sd.org_id = ${t.orgId}
                and regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') = regexp_replace(sd.signer_registration, '[-./[:space:]]', '', 'g')
                and upper(btrim(cm.registration_uf)) = upper(btrim(sd.signer_uf))))
          or (${t.kind} = 'examiner_attestation'
            and exists (select 1 from public.aso_signed_documents sd
              join public.medicos cm on cm.id = ${t.releasedByMedicoId} and cm.org_id = sd.org_id
              where sd.id = ${t.signedAsoId} and sd.org_id = ${t.orgId}
                and regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') <> ''
                and regexp_replace(cm.crm, '[-./[:space:]]', '', 'g') = regexp_replace(sd.signer_registration, '[-./[:space:]]', '', 'g')
                and upper(btrim(cm.registration_uf)) = upper(btrim(sd.signer_uf)))))`,
    }),
  ],
).enableRLS();

export type AsoExternalRelease = InferSelectModel<typeof asoExternalReleases>;
