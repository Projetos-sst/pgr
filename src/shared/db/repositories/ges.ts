import "server-only";

import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";

import {
  resolveExposedTotal,
  buildExposedWorkersMap,
} from "@/shared/domains/pgr/exposed-workers";
import {
  toGesListItem,
  type GesListItem,
  type GesValues,
} from "@/shared/domains/pgr/ges";
import { AlreadySignedError } from "@/shared/errors/already-signed-error";
import { EntityInUseError } from "@/shared/errors/entity-in-use-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";
import {
  containsPattern,
  joinDescription,
  SELECT_OPTIONS_LIMIT,
  toOptionsPage,
  type GesOptionsQuery,
  type SelectOptionsPage,
} from "@/shared/domains/platform/select-options";

import { withOrg, type TenantTransaction } from "../with-org";
import { ges, type Ges } from "../schema/ges";
import { workUnits } from "../schema/work-units";
import { gesJobRoles } from "../schema/ges-job-roles";
import { employees } from "../schema/employees";
import { occupationalImmunizationRequirements } from "../schema/occupational-immunization";
import { auditedTenantWrite } from "./audited-write";
import {
  assertGesWithoutImmunizationRecordsTx,
  gesImmunizationDependentsTx,
  isRestrictFkViolation,
} from "./immunization-guard";
import { classifyGesPgrsTx } from "./pgr-issued";

export type ListGesParams = PageParams & {
  companyId?: string;
  workUnitId?: string;
  search?: string;
};

export type GesListResult = Paginated<GesListItem> & { totalWorkers: number };

function toGesColumns(input: GesValues) {
  return {
    companyId: input.companyId,
    workUnitId: input.workUnitId,
    name: input.name,
    processDescription: input.processDescription ?? null,
    constructionType: input.constructionType ?? null,
    ceilingHeight: input.ceilingHeight ?? null,
    floor: input.floor ?? null,
    roof: input.roof ?? null,
    lighting: input.lighting ?? null,
    ventilation: input.ventilation ?? null,
    otherCharacteristics: input.otherCharacteristics ?? null,
  };
}

async function assertWorkUnitInCompany(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  workUnitId: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: workUnits.id })
    .from(workUnits)
    .where(
      and(
        eq(workUnits.orgId, orgId),
        eq(workUnits.id, workUnitId),
        eq(workUnits.companyId, companyId),
      ),
    )
    .limit(1);
  if (!row) throw new ReferenceNotFoundError("work_unit");
}

export async function listGes(
  orgId: string,
  params: ListGesParams = {},
): Promise<GesListResult> {
  const { limit, offset } = resolvePageParams(params);
  const filters: SQL[] = [eq(ges.orgId, orgId)];
  if (params.companyId) filters.push(eq(ges.companyId, params.companyId));
  if (params.workUnitId) filters.push(eq(ges.workUnitId, params.workUnitId));
  const search = params.search?.trim();
  if (search) {
    const term = containsPattern(search);
    filters.push(or(ilike(ges.name, term), ilike(ges.processDescription, term))!);
  }
  const where = and(...filters);

  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({
        id: ges.id,
        name: ges.name,
        processDescription: ges.processDescription,
        exposed: sql<number>`coalesce(sum(${gesJobRoles.workerCount}), 0)::int`,
      })
      .from(ges)
      .leftJoin(
        gesJobRoles,
        and(eq(gesJobRoles.gesId, ges.id), eq(gesJobRoles.orgId, orgId)),
      )
      .where(where)
      .groupBy(ges.id)
      .orderBy(desc(ges.createdAt))
      .limit(limit)
      .offset(offset);

    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(ges)
      .where(where);

    const [{ totalWorkers }] = await tx
      .select({
        totalWorkers: sql<number>`coalesce(sum(${gesJobRoles.workerCount}), 0)::int`,
      })
      .from(gesJobRoles)
      .innerJoin(ges, eq(ges.id, gesJobRoles.gesId))
      .where(and(eq(gesJobRoles.orgId, orgId), where));

    return {
      rows: rows.map((row) => toGesListItem(row, { total: row.exposed })),
      total,
      totalWorkers,
    };
  });
}

/**
 * Seletor de GES com busca (F8 · P11), pelo nome. `companyId`/`workUnitId` só restringem:
 * com a empresa X, um GES da empresa Y nunca aparece. O escopo do colaborador vem da RLS.
 */
export async function searchGesOptions(
  orgId: string,
  query: GesOptionsQuery,
): Promise<SelectOptionsPage> {
  const filters: SQL[] = [eq(ges.orgId, orgId)];
  if (query.companyId) filters.push(eq(ges.companyId, query.companyId));
  if (query.workUnitId) filters.push(eq(ges.workUnitId, query.workUnitId));
  if (query.id) filters.push(eq(ges.id, query.id));
  if (query.q) filters.push(ilike(ges.name, containsPattern(query.q)));
  const rows = await withOrg(orgId, (tx) =>
    tx
      .select({ id: ges.id, name: ges.name, workUnitName: workUnits.name })
      .from(ges)
      .leftJoin(
        workUnits,
        and(eq(workUnits.id, ges.workUnitId), eq(workUnits.orgId, orgId)),
      )
      .where(and(...filters))
      .orderBy(asc(ges.name), asc(ges.id))
      .limit(SELECT_OPTIONS_LIMIT + 1),
  );
  return toOptionsPage(rows, (row) => ({
    value: row.id,
    label: row.name,
    description: joinDescription(row.workUnitName),
  }));
}

export async function getGesById(orgId: string, id: string): Promise<Ges | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(ges)
      .where(and(eq(ges.orgId, orgId), eq(ges.id, id)))
      .limit(1);
    return row ?? null;
  });
}

export async function createGes(orgId: string, input: GesValues): Promise<Ges> {
  return auditedTenantWrite(orgId, "pgr.ges.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      await assertWorkUnitInCompany(tx, orgId, input.companyId, input.workUnitId);
      const [row] = await tx
        .insert(ges)
        .values({ orgId, ...toGesColumns(input) })
        .returning();
      return row;
    }),
  );
}

export async function updateGes(
  orgId: string,
  id: string,
  input: GesValues,
): Promise<Ges | null> {
  return auditedTenantWrite(orgId, "pgr.ges.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      await assertWorkUnitInCompany(tx, orgId, input.companyId, input.workUnitId);
      const [row] = await tx
        .update(ges)
        .set({ ...toGesColumns(input), updatedAt: new Date() })
        .where(and(eq(ges.orgId, orgId), eq(ges.id, id)))
        .returning();
      return row ?? null;
    }),
  );
}

/** `companyId` permite filtrar o seletor pela empresa escolhida (função × GES). */
export type GesOption = { id: string; name: string; companyId: string };

export async function listGesOptions(orgId: string): Promise<GesOption[]> {
  return withOrg(orgId, (tx) =>
    tx
      .select({ id: ges.id, name: ges.name, companyId: ges.companyId })
      .from(ges)
      .where(eq(ges.orgId, orgId))
      .orderBy(asc(ges.name)),
  );
}

const GES_IN_ISSUED_PGR_MESSAGE =
  "Este GES está em PGR emitido ou vigente e não pode ser excluído. Crie uma nova versão dele para mudar os rascunhos.";

export async function deleteGes(orgId: string, id: string): Promise<boolean> {
  return auditedTenantWrite(orgId, "pgr.ges.write_rejected", async () => {
    try {
      return await withOrg(orgId, async (tx) => {
        // NOB-110 (F6c2): registros de imunização dos lotados barram; o requisito cai junto.
        await assertGesWithoutImmunizationRecordsTx(tx, orgId, id);
        const { issued } = await classifyGesPgrsTx(tx, orgId, id);
        if (issued.length > 0) throw new AlreadySignedError(GES_IN_ISSUED_PGR_MESSAGE);
        const rows = await tx
          .delete(ges)
          .where(and(eq(ges.orgId, orgId), eq(ges.id, id)))
          .returning({ id: ges.id });
        return rows.length > 0;
      });
    } catch (error) {
      // Outra FK RESTRICT na cadeia (ex.: máquina instalada no GES) → em uso, não 422.
      if (isRestrictFkViolation(error))
        throw new EntityInUseError(
          "O GES tem registros vinculados que impedem a exclusão.",
        );
      throw error;
    }
  });
}

export async function countExposedWorkersByGes(
  orgId: string,
  gesId: string,
): Promise<number> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        total: sql<number>`coalesce(sum(${gesJobRoles.workerCount}), 0)::int`,
      })
      .from(gesJobRoles)
      .where(and(eq(gesJobRoles.orgId, orgId), eq(gesJobRoles.gesId, gesId)));
    return resolveExposedTotal(row);
  });
}

export async function countGesDependents(
  orgId: string,
  gesId: string,
): Promise<{
  jobRoleLinks: number;
  employees: number;
  immunizationRequirements: number;
  immunizationRecords: number;
  /** 1 quando a Medicina está desligada na empresa: registros de saúde podem não aparecer. */
  healthRecordsMayBeHidden: number;
}> {
  return withOrg(orgId, async (tx) => {
    const [links] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(gesJobRoles)
      .where(and(eq(gesJobRoles.orgId, orgId), eq(gesJobRoles.gesId, gesId)));
    const [emps] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(employees)
      .where(and(eq(employees.orgId, orgId), eq(employees.gesId, gesId)));
    // NOB-110 (F6c2): requisitos de imunização caem com o GES; os registros dos lotados barram.
    const [immunization] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(occupationalImmunizationRequirements)
      .where(
        and(
          eq(occupationalImmunizationRequirements.orgId, orgId),
          eq(occupationalImmunizationRequirements.gesId, gesId),
        ),
      );
    return {
      jobRoleLinks: links.total,
      employees: emps.total,
      immunizationRequirements: immunization.total,
      ...(await gesImmunizationDependentsTx(tx, orgId, gesId)),
    };
  });
}

export async function exposedWorkersByGesMap(
  orgId: string,
): Promise<Record<string, number>> {
  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({
        gesId: ges.id,
        total: sql<number>`coalesce(sum(${gesJobRoles.workerCount}), 0)::int`,
      })
      .from(ges)
      .leftJoin(gesJobRoles, eq(gesJobRoles.gesId, ges.id))
      .where(eq(ges.orgId, orgId))
      .groupBy(ges.id);
    return buildExposedWorkersMap(rows);
  });
}
