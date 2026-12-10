import { sql, type InferSelectModel } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { appRuntimeRole } from "../roles";
import { companies } from "./companies";
import { coordinatorAssignmentInForceToday } from "./coordinator-in-force";
import { companyModuleScope } from "./module-policy";
import { orgs } from "./orgs";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;
const actor = sql`current_setting('app.current_actor', true)`;

/**
 * Blocos editáveis do texto-base do PCMSO (NOB-109; catálogo em
 * `domains/medicine/pcmso-text-template.ts`). Cada linha é uma versão imutável por (empresa,
 * bloco): texto próprio do coordenador (`body`) ou adoção expressa do texto padrão do modelo
 * (`reverted_to_default`, com o texto adotado em `body` e o SHA-256 dele). A vigente é a mais recente. Só inclusão para o
 * `app_runtime`, e só pela conta vinculada ao coordenador em vigor hoje, médico com identidade
 * verificada (mesma regra dos critérios de interpretação).
 */
export const pcmsoTextBlocks = pgTable(
  "pcmso_text_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id").notNull(),
    blockKey: text("block_key").notNull(),
    version: integer("version").notNull(),
    // Texto efetivo da versão: o próprio do coordenador ou, na adoção, o texto padrão adotado.
    body: text("body").notNull(),
    revertedToDefault: boolean("reverted_to_default").notNull().default(false),
    // SHA-256 do texto padrão adotado (só na adoção): o modelo mudou → a conferência avisa de novo.
    adoptedDefaultSha256: text("adopted_default_sha256"),
    templateVersion: text("template_version").notNull(),
    // Proveniência: sem FK, para a autoria sobreviver a mudanças no cadastro do médico.
    authoredByMedicoId: uuid("authored_by_medico_id").notNull(),
    authoredByUser: text("authored_by_user").notNull(),
    authoredAt: timestamp("authored_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.companyId, t.orgId],
      foreignColumns: [companies.id, companies.orgId],
    }).onDelete("cascade"),
    unique("uq_pcmso_text_blocks_version").on(
      t.orgId,
      t.companyId,
      t.blockKey,
      t.version,
    ),
    index("idx_pcmso_text_blocks_company").on(t.orgId, t.companyId, t.blockKey),
    check("ck_pcmso_text_blocks_key", sql`${t.blockKey} ~ '^[a-z][a-z_]{2,63}$'`),
    check("ck_pcmso_text_blocks_version", sql`${t.version} > 0`),
    check(
      "ck_pcmso_text_blocks_body",
      sql`length(btrim(${t.body})) > 0 and length(${t.body}) <= 8000`,
    ),
    check(
      "ck_pcmso_text_blocks_adopted",
      sql`(${t.revertedToDefault} and ${t.adoptedDefaultSha256} is not null and ${t.adoptedDefaultSha256} ~ '^[0-9a-f]{64}$') or (not ${t.revertedToDefault} and ${t.adoptedDefaultSha256} is null)`,
    ),
    check("ck_pcmso_text_blocks_template", sql`length(btrim(${t.templateVersion})) > 0`),
    pgPolicy("pcmso_text_blocks_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
    pgPolicy("pcmso_text_blocks_module_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: companyModuleScope(t.orgId, t.companyId, "medicine"),
      withCheck: companyModuleScope(t.orgId, t.companyId, "medicine"),
    }),
    // Só a conta vinculada ao coordenador com designação em vigor hoje (única), em nome desse
    // médico, com identidade verificada (função central; NOB-158). Psicólogo, owner e equipe não.
    pgPolicy("pcmso_text_blocks_insert", {
      as: "restrictive",
      for: "insert",
      to: appRuntimeRole,
      withCheck: sql`${t.authoredByUser} = ${actor} and exists (select 1 from public.pcmso_coordinator_assignments a
        where a.org_id = ${t.orgId} and a.company_id = ${t.companyId}
          and ${coordinatorAssignmentInForceToday("a")}
          and a.medico_id = ${t.authoredByMedicoId}
          and a.medico_id in (select public.actor_clinical_medico_ids(a.org_id)))`,
    }),
  ],
).enableRLS();

export type PcmsoTextBlock = InferSelectModel<typeof pcmsoTextBlocks>;
