import "server-only";

import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";

import {
  resolveExposedTotal,
  toGesExposedWorkersDto,
  type GesExposedWorkersDto,
  type GesExposedWorkersValues,
} from "@/shared/domains/pgr/exposed-workers";
import { GES_ALREADY_VERSIONED_MESSAGE } from "@/shared/domains/pgr/ges-lineage";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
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
import { formControls } from "../schema/form-controls";
import { machineInstallations } from "../schema/machine-installations";
import { pgrGes } from "../schema/pgr";
import { occupationalImmunizationRequirements } from "../schema/occupational-immunization";
import { auditedTenantWrite } from "./audited-write";
import {
  assertGesWithoutImmunizationRecordsTx,
  gesImmunizationDependentsTx,
} from "./immunization-guard";
import {
  currentVersionsOnlyTx,
  gesHasSuccessor,
  lineageSuccessorTx,
} from "./ges-lineage";
import { inventoryDeleteGuardError } from "./inventory-delete-guard";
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

export const GES_COMPANY_LOCKED_MESSAGE =
  "Este GES já está em PGR, tem funções ou funcionários desta empresa. Para usá-lo em outra empresa, copie o GES.";

/**
 * A empresa de um GES só muda enquanto ele não tem vínculo nenhum. Com PGR, função ou
 * funcionário, a troca deixaria o PGR da empresa de origem exibindo GES, riscos e funções de
 * outra empresa (o mesmo estado que a 0135 recusa no vínculo PGR↔GES). `null` = GES inexistente.
 */
async function assertGesCompanyChangeAllowed(
  tx: TenantTransaction,
  orgId: string,
  id: string,
  nextCompanyId: string,
): Promise<boolean> {
  const [current] = await tx
    .select({ companyId: ges.companyId })
    .from(ges)
    .where(and(eq(ges.orgId, orgId), eq(ges.id, id)))
    .limit(1);
  if (!current) return false;
  if (current.companyId === nextCompanyId) return true;
  const [linked] = await tx
    .select({ linked: sql<boolean>`true` })
    .from(ges)
    .where(
      and(
        eq(ges.orgId, orgId),
        eq(ges.id, id),
        or(
          sql`exists (select 1 from ${pgrGes} where ${pgrGes.orgId} = ${orgId} and ${pgrGes.gesId} = ${id})`,
          sql`exists (select 1 from ${gesJobRoles} where ${gesJobRoles.orgId} = ${orgId} and ${gesJobRoles.gesId} = ${id})`,
          sql`exists (select 1 from ${employees} where ${employees.orgId} = ${orgId} and ${employees.gesId} = ${id})`,
        ),
      ),
    )
    .limit(1);
  if (linked) {
    throw new ValidationError(GES_COMPANY_LOCKED_MESSAGE, {
      companyId: GES_COMPANY_LOCKED_MESSAGE,
    });
  }
  return true;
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
        informed: ges.exposedWorkersInformed,
        isPreviousVersion: gesHasSuccessor,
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
        totalWorkers: sql<number>`coalesce(sum(coalesce(${ges.exposedWorkersInformed}, (select coalesce(sum(r.worker_count), 0) from public.ges_job_roles r where r.ges_id = "ges"."id" and r.org_id = ${orgId}))), 0)::int`,
      })
      .from(ges)
      .where(and(where, sql`not ${gesHasSuccessor}`));

    return {
      rows: rows.map((row) =>
        toGesListItem(row, { total: row.exposed, informed: row.informed }),
      ),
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
  if (query.purpose === "pgr" && !query.id) filters.push(sql`not ${gesHasSuccessor}`);
  const rows = await withOrg(orgId, async (tx) => {
    if (query.purpose === "assignment" && !query.id)
      filters.push(await currentVersionsOnlyTx(tx, orgId, query.companyId));
    return tx
      .select({ id: ges.id, name: ges.name, workUnitName: workUnits.name })
      .from(ges)
      .leftJoin(
        workUnits,
        and(eq(workUnits.id, ges.workUnitId), eq(workUnits.orgId, orgId)),
      )
      .where(and(...filters))
      .orderBy(asc(ges.name), asc(ges.id))
      .limit(SELECT_OPTIONS_LIMIT + 1);
  });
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
      if (!(await assertGesCompanyChangeAllowed(tx, orgId, id, input.companyId))) {
        return null;
      }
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

const GES_WITH_MACHINES_MESSAGE =
  "O GES tem máquinas instaladas. Retire as máquinas antes de excluir o GES.";

async function detachGesLinksTx(
  tx: TenantTransaction,
  orgId: string,
  id: string,
  successorId: string | null,
) {
  await tx.delete(pgrGes).where(and(eq(pgrGes.orgId, orgId), eq(pgrGes.gesId, id)));
  await tx
    .update(employees)
    .set({ gesId: successorId })
    .where(and(eq(employees.orgId, orgId), eq(employees.gesId, id)));
  await tx
    .update(formControls)
    .set({ gesId: successorId })
    .where(and(eq(formControls.orgId, orgId), eq(formControls.gesId, id)));
}

export { SCOPE_WITH_INVENTORY_MESSAGE } from "@/shared/domains/pgr/ges";

function isGesForeignKeyError(value: object): boolean {
  return (
    "code" in value &&
    value.code === "23503" &&
    "constraint_name" in value &&
    String(value.constraint_name).startsWith("ges_")
  );
}

export function isGesInventoryFkViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth <= 5; depth += 1) {
    if (typeof current !== "object" || current === null) return false;
    if (isGesForeignKeyError(current)) return true;
    current = "cause" in current ? current.cause : null;
  }
  return false;
}

export async function deleteGes(orgId: string, id: string): Promise<boolean> {
  return auditedTenantWrite(orgId, "pgr.ges.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      await assertGesWithoutImmunizationRecordsTx(tx, orgId, id);
      const { issued } = await classifyGesPgrsTx(tx, orgId, id);
      if (issued.length > 0) throw new AlreadySignedError(GES_IN_ISSUED_PGR_MESSAGE);
      const [machine] = await tx
        .select({ id: machineInstallations.id })
        .from(machineInstallations)
        .where(
          and(eq(machineInstallations.orgId, orgId), eq(machineInstallations.gesId, id)),
        )
        .limit(1);
      if (machine) throw new EntityInUseError(GES_WITH_MACHINES_MESSAGE);
      const [row] = await tx
        .select({
          deleted: sql<boolean>`public.soft_delete_ges(${orgId}, ${id}::uuid)`,
          lineageKey: sql<string>`coalesce(${ges.lineageId}, ${ges.id})`,
          companyId: ges.companyId,
        })
        .from(ges)
        .where(and(eq(ges.orgId, orgId), eq(ges.id, id)));
      if (!row?.deleted) return false;
      await detachGesLinksTx(tx, orgId, id, await lineageSuccessorTx(tx, orgId, row));
      return true;
    }).catch((error: unknown) => {
      // A RPC confere todos os PGRs do GES (sem a RLS do ator) e o escopo do ator sobre eles.
      throw inventoryDeleteGuardError(error, GES_IN_ISSUED_PGR_MESSAGE);
    }),
  );
}

async function exposedWorkersDtoTx(
  tx: TenantTransaction,
  orgId: string,
  gesId: string,
): Promise<GesExposedWorkersDto> {
  const [sum] = await tx
    .select({
      total: sql<number>`coalesce(sum(${gesJobRoles.workerCount}), 0)::int`,
    })
    .from(gesJobRoles)
    .where(and(eq(gesJobRoles.orgId, orgId), eq(gesJobRoles.gesId, gesId)));
  const [adjustment] = await tx
    .select({
      informed: ges.exposedWorkersInformed,
      reason: ges.exposedWorkersReason,
      informedBy: ges.exposedWorkersInformedBy,
      informedAt: ges.exposedWorkersInformedAt,
    })
    .from(ges)
    .where(and(eq(ges.orgId, orgId), eq(ges.id, gesId)))
    .limit(1);
  return toGesExposedWorkersDto({
    computed: resolveExposedTotal(sum),
    informed: adjustment?.informed ?? null,
    reason: adjustment?.reason ?? null,
    informedBy: adjustment?.informedBy ?? null,
    informedAt: adjustment?.informedAt ?? null,
  });
}

export async function getGesExposedWorkers(
  orgId: string,
  gesId: string,
): Promise<GesExposedWorkersDto> {
  return withOrg(orgId, async (tx) => {
    await loadGesForAdjustmentTx(tx, orgId, gesId);
    return exposedWorkersDtoTx(tx, orgId, gesId);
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

async function loadGesForAdjustmentTx(tx: TenantTransaction, orgId: string, id: string) {
  const [row] = await tx
    .select({ id: ges.id, hasSuccessor: gesHasSuccessor })
    .from(ges)
    .where(and(eq(ges.orgId, orgId), eq(ges.id, id)))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row;
}

type ExposedAdjustmentColumns = {
  exposedWorkersInformed: number | null;
  exposedWorkersReason: string | null;
  exposedWorkersInformedBy: string | null;
  exposedWorkersInformedAt: SQL | null;
};

function writeExposedAdjustment(
  orgId: string,
  id: string,
  values: ExposedAdjustmentColumns,
): Promise<GesExposedWorkersDto> {
  return auditedTenantWrite(orgId, "pgr.ges.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const found = await loadGesForAdjustmentTx(tx, orgId, id);
      if (found.hasSuccessor) throw new ValidationError(GES_ALREADY_VERSIONED_MESSAGE);
      await tx
        .update(ges)
        .set(values)
        .where(and(eq(ges.orgId, orgId), eq(ges.id, id)));
      return exposedWorkersDtoTx(tx, orgId, id);
    }),
  );
}

export function setGesExposedWorkers(
  orgId: string,
  id: string,
  input: GesExposedWorkersValues,
  userId: string,
): Promise<GesExposedWorkersDto> {
  return writeExposedAdjustment(orgId, id, {
    exposedWorkersInformed: input.informed,
    exposedWorkersReason: input.reason,
    exposedWorkersInformedBy: userId,
    exposedWorkersInformedAt: sql`now()`,
  });
}

export function clearGesExposedWorkers(
  orgId: string,
  id: string,
): Promise<GesExposedWorkersDto> {
  return writeExposedAdjustment(orgId, id, {
    exposedWorkersInformed: null,
    exposedWorkersReason: null,
    exposedWorkersInformedBy: null,
    exposedWorkersInformedAt: null,
  });
}
