import "server-only";

import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";

import {
  CLINIC_CNPJ_TAKEN_MESSAGE,
  CLINIC_IN_USE_MESSAGE,
  type ClinicOption,
  type ClinicStatus,
  type ClinicValues,
} from "@/shared/domains/medicine/clinics";
import { DuplicateError } from "@/shared/errors/duplicate-error";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import { withOrg } from "../with-org";
import { clinics, type Clinic } from "../schema/clinics";
import { medicalExamPlanItems } from "../schema/medical-exam-plans";
import { auditedTenantWrite } from "./audited-write";

export type ListClinicsParams = PageParams & {
  search?: string;
  status?: ClinicStatus;
};

export async function listClinics(
  orgId: string,
  params: ListClinicsParams = {},
): Promise<Paginated<Clinic>> {
  const { limit, offset } = resolvePageParams(params);
  const search = params.search?.trim();
  const filters: SQL[] = [eq(clinics.orgId, orgId)];
  if (search) {
    const digits = search.replace(/[.\/\-\s]/g, "").toUpperCase();
    filters.push(
      or(
        ilike(clinics.name, `%${search}%`),
        ilike(clinics.city, `%${search}%`),
        ...(digits ? [ilike(clinics.cnpj, `%${digits}%`)] : []),
      ) as SQL,
    );
  }
  if (params.status) filters.push(eq(clinics.status, params.status));
  const where = and(...filters);
  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select()
      .from(clinics)
      .where(where)
      .orderBy(asc(clinics.name), asc(clinics.id))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(clinics)
      .where(where);
    return { rows, total };
  });
}

/** Clínicas ativas (id, nome, cidade/UF) para o select do plano de exames. */
export async function listClinicOptions(orgId: string): Promise<ClinicOption[]> {
  return withOrg(orgId, (tx) =>
    tx
      .select({
        id: clinics.id,
        name: clinics.name,
        city: clinics.city,
        state: clinics.state,
      })
      .from(clinics)
      .where(and(eq(clinics.orgId, orgId), eq(clinics.status, "active")))
      .orderBy(asc(clinics.name)),
  );
}

export async function getClinicById(orgId: string, id: string): Promise<Clinic | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(clinics)
      .where(and(eq(clinics.orgId, orgId), eq(clinics.id, id)))
      .limit(1);
    return row ?? null;
  });
}

/** SQLSTATE e constraint do erro do postgres-js (embrulhado pelo Drizzle na cadeia `cause`). */
function pgViolation(error: unknown, code: string): string | null {
  let current: unknown = error;
  for (let depth = 0; depth <= 5 && current; depth += 1) {
    if (typeof current !== "object") return null;
    const pg = current as { code?: unknown; constraint_name?: unknown; cause?: unknown };
    if (pg.code === code)
      return typeof pg.constraint_name === "string" ? pg.constraint_name : "";
    current = pg.cause;
  }
  return null;
}

async function withCnpjDuplicate<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (pgViolation(error, "23505") === "uq_clinics_org_cnpj")
      throw new DuplicateError(CLINIC_CNPJ_TAKEN_MESSAGE, { field: "cnpj" });
    throw error;
  }
}

function values(input: ClinicValues) {
  return {
    name: input.name,
    cnpj: input.cnpj ?? null,
    zipCode: input.zipCode ?? null,
    street: input.street ?? null,
    number: input.number ?? null,
    complement: input.complement ?? null,
    district: input.district ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    phone: input.phone ?? null,
    email: input.email ?? null,
    contactName: input.contactName ?? null,
    notes: input.notes ?? null,
    status: input.status,
  };
}

export async function createClinic(orgId: string, input: ClinicValues): Promise<Clinic> {
  return auditedTenantWrite(orgId, "medicine.clinics.write_rejected", () =>
    withCnpjDuplicate(() =>
      withOrg(orgId, async (tx) => {
        const [row] = await tx
          .insert(clinics)
          .values({ orgId, ...values(input) })
          .returning();
        return row;
      }),
    ),
  );
}

export async function updateClinic(
  orgId: string,
  id: string,
  input: ClinicValues,
): Promise<Clinic | null> {
  return auditedTenantWrite(orgId, "medicine.clinics.write_rejected", () =>
    withCnpjDuplicate(() =>
      withOrg(orgId, async (tx) => {
        const [row] = await tx
          .update(clinics)
          .set({ ...values(input), updatedAt: new Date() })
          .where(and(eq(clinics.orgId, orgId), eq(clinics.id, id)))
          .returning();
        return row ?? null;
      }),
    ),
  );
}

export type ClinicDependents = { examPlanItems: number; examPlans: number };

/**
 * Itens de plano de exames (rascunho, aprovado ou substituído) que indicam a clínica. Só conta o
 * que o tenant enxerga (empresas com o módulo de Medicina); a FK RESTRICT é o backstop do resto.
 * `null` quando a clínica não existe no tenant.
 */
export async function countClinicDependents(
  orgId: string,
  id: string,
): Promise<ClinicDependents | null> {
  return withOrg(orgId, async (tx) => {
    const [clinic] = await tx
      .select({ id: clinics.id })
      .from(clinics)
      .where(and(eq(clinics.orgId, orgId), eq(clinics.id, id)))
      .limit(1);
    if (!clinic) return null;
    const [row] = await tx
      .select({
        examPlanItems: sql<number>`count(*)::int`,
        examPlans: sql<number>`count(distinct ${medicalExamPlanItems.planId})::int`,
      })
      .from(medicalExamPlanItems)
      .where(
        and(
          eq(medicalExamPlanItems.orgId, orgId),
          eq(medicalExamPlanItems.clinicId, id),
        ),
      );
    return { examPlanItems: row.examPlanItems, examPlans: row.examPlans };
  });
}

/**
 * Excluir clínica indicada em plano de exames (inclusive aprovado ou substituído, que fazem parte do
 * histórico do PCMSO) é recusado com IN_USE: a conferência roda antes (mensagem exata) e a FK
 * `fk_exam_plan_items_clinic` (RESTRICT) cobre o que a RLS esconde ou o que foi gravado em paralelo.
 */
export async function deleteClinic(orgId: string, id: string): Promise<boolean> {
  return auditedTenantWrite(orgId, "medicine.clinics.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const [used] = await tx
        .select({ id: medicalExamPlanItems.id })
        .from(medicalExamPlanItems)
        .where(
          and(
            eq(medicalExamPlanItems.orgId, orgId),
            eq(medicalExamPlanItems.clinicId, id),
          ),
        )
        .limit(1);
      if (used) throw new EntityInUseError(CLINIC_IN_USE_MESSAGE);
      try {
        const rows = await tx
          .delete(clinics)
          .where(and(eq(clinics.orgId, orgId), eq(clinics.id, id)))
          .returning({ id: clinics.id });
        return rows.length > 0;
      } catch (error) {
        if (pgViolation(error, "23503") !== null)
          throw new EntityInUseError(CLINIC_IN_USE_MESSAGE);
        throw error;
      }
    }),
  );
}
