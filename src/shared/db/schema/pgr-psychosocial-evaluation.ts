import { sql, type InferSelectModel } from "drizzle-orm";
import {
  check,
  date,
  index,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import {
  PSYCHOSOCIAL_EVALUATION_OUTCOMES,
  PSYCHOSOCIAL_LISTENING_METHODS,
} from "@/shared/domains/pgr/psychosocial-evaluation";

import { appRuntimeRole } from "../roles";
import { ges } from "./ges";
import { orgs } from "./orgs";
import { pgr } from "./pgr";
import { psychosocialCampaigns } from "./psychosocial";

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;

export const psychosocialEvaluationOutcome = pgEnum(
  "psychosocial_evaluation_outcome",
  PSYCHOSOCIAL_EVALUATION_OUTCOMES,
);

export const psychosocialListeningMethod = pgEnum(
  "psychosocial_listening_method",
  PSYCHOSOCIAL_LISTENING_METHODS,
);

export const pgrGesPsychosocialEvaluations = pgTable(
  "pgr_ges_psychosocial_evaluations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    pgrId: uuid("pgr_id")
      .notNull()
      .references(() => pgr.id, { onDelete: "cascade" }),
    gesId: uuid("ges_id")
      .notNull()
      .references(() => ges.id, { onDelete: "cascade" }),
    outcome: psychosocialEvaluationOutcome("outcome").notNull(),
    justification: text("justification").notNull(),
    listeningMethod: psychosocialListeningMethod("listening_method").notNull(),
    listeningDescription: text("listening_description"),
    campaignId: uuid("campaign_id").references(() => psychosocialCampaigns.id, {
      onDelete: "set null",
    }),
    confirmedBy: text("confirmed_by").notNull(),
    confirmedOn: date("confirmed_on").notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_pgr_ges_psychosocial_eval_org_id").on(t.orgId),
    index("idx_pgr_ges_psychosocial_eval_pgr_id").on(t.pgrId),
    unique("uq_pgr_ges_psychosocial_eval_org_pgr_ges").on(t.orgId, t.pgrId, t.gesId),
    check(
      "ck_pgr_ges_psychosocial_eval_justification",
      sql`char_length(btrim(${t.justification})) >= 20`,
    ),
    pgPolicy("pgr_ges_psychosocial_eval_pgr_access", {
      as: "restrictive",
      for: "all",
      to: appRuntimeRole,
      using: sql`exists (select 1 from public.pgr parent where parent.id = ${t.pgrId} and parent.org_id = ${t.orgId})`,
      withCheck: sql`exists (select 1 from public.pgr parent where parent.id = ${t.pgrId} and parent.org_id = ${t.orgId})`,
    }),
    pgPolicy("pgr_ges_psychosocial_eval_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

export type PgrGesPsychosocialEvaluation = InferSelectModel<
  typeof pgrGesPsychosocialEvaluations
>;
