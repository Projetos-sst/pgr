import {
  check,
  index,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql, type InferInsertModel, type InferSelectModel } from "drizzle-orm";

import { appRuntimeRole } from "../roles";
import { addressColumns } from "./address-columns";
import { orgs } from "./orgs";

export const clinicStatus = pgEnum("clinic_status", ["active", "inactive"]);

const tenantScope = sql`org_id = current_setting('app.current_org', true)`;

/**
 * Clínicas/locais que executam os exames do PCMSO (questionário do médico, P2; MED-04/MED-08).
 * Cadastro do escritório, isolado por tenant. O plano de exames aponta para a clínica de cada exame
 * (`medical_exam_plan_items.clinic_id`, RESTRICT): clínica em uso não se exclui, inativa-se. CNPJ é
 * opcional e único no escritório quando informado. Sem portal nem login de clínica (NOB-122 fora).
 */
export const clinics = pgTable(
  "clinics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    cnpj: text("cnpj"),
    ...addressColumns(),
    phone: text("phone"),
    email: text("email"),
    contactName: text("contact_name"),
    notes: text("notes"),
    status: clinicStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Alvo das FKs compostas (id, org_id): constraint (não índice) para existir antes das FKs.
    unique("uq_clinics_id_org").on(t.id, t.orgId),
    index("idx_clinics_org_name").on(t.orgId, t.name),
    // NULL não colide (CNPJ opcional); informado, é único no escritório.
    uniqueIndex("uq_clinics_org_cnpj").on(t.orgId, t.cnpj),
    check("ck_clinics_name", sql`length(btrim(${t.name})) > 0`),
    check("ck_clinics_cnpj", sql`${t.cnpj} is null or ${t.cnpj} ~ '^[0-9A-Z]{14}$'`),
    pgPolicy("clinics_isolation", {
      for: "all",
      to: appRuntimeRole,
      using: tenantScope,
      withCheck: tenantScope,
    }),
  ],
).enableRLS();

export type Clinic = InferSelectModel<typeof clinics>;
export type NewClinic = InferInsertModel<typeof clinics>;
