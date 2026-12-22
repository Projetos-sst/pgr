import "server-only";

import { and, eq, sql } from "drizzle-orm";

import {
  resolveEffectiveExposed,
  type EffectiveExposed,
} from "@/shared/domains/pgr/exposed-workers";

import type { TenantTransaction } from "../with-org";
import { ges } from "../schema/ges";
import { gesJobRoles } from "../schema/ges-job-roles";
import { pgrGes, pgrGesExposedSnapshots } from "../schema/pgr";
import { isPgrIssuedTx } from "./pgr-issued";

export type PgrGesExposed = EffectiveExposed & { reason: string | null };

async function liveExposedByGesTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<Map<string, PgrGesExposed>> {
  const rows = await tx
    .select({
      gesId: pgrGes.gesId,
      computed: sql<number>`coalesce(sum(${gesJobRoles.workerCount}), 0)::int`,
      informed: ges.exposedWorkersInformed,
      reason: ges.exposedWorkersReason,
    })
    .from(pgrGes)
    .innerJoin(ges, and(eq(ges.id, pgrGes.gesId), eq(ges.orgId, orgId)))
    .leftJoin(
      gesJobRoles,
      and(eq(gesJobRoles.gesId, pgrGes.gesId), eq(gesJobRoles.orgId, orgId)),
    )
    .where(and(eq(pgrGes.orgId, orgId), eq(pgrGes.pgrId, pgrId)))
    .groupBy(pgrGes.gesId, ges.exposedWorkersInformed, ges.exposedWorkersReason);
  return new Map(
    rows.map((row) => [
      row.gesId,
      {
        ...resolveEffectiveExposed({ computed: row.computed, informed: row.informed }),
        reason: row.reason,
      },
    ]),
  );
}

async function snapshotExposedByGesTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<Map<string, PgrGesExposed>> {
  const rows = await tx
    .select()
    .from(pgrGesExposedSnapshots)
    .where(
      and(eq(pgrGesExposedSnapshots.orgId, orgId), eq(pgrGesExposedSnapshots.pgrId, pgrId)),
    );
  return new Map(
    rows.map((row) => [
      row.gesId,
      {
        computed: row.computed,
        informed: row.informed,
        effective: row.effective,
        adjusted: row.informed !== null,
        reason: row.reason,
      },
    ]),
  );
}

export async function freezeExposedSnapshotsIfIssuedTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<void> {
  if (!(await isPgrIssuedTx(tx, orgId, pgrId))) return;
  const live = await liveExposedByGesTx(tx, orgId, pgrId);
  if (live.size === 0) return;
  await tx
    .insert(pgrGesExposedSnapshots)
    .values(
      [...live].map(([gesId, value]) => ({
        orgId,
        pgrId,
        gesId,
        computed: value.computed,
        informed: value.informed,
        effective: value.effective,
        reason: value.reason,
      })),
    )
    .onConflictDoNothing();
}

export async function releaseExposedSnapshotsIfNotIssuedTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<void> {
  if (await isPgrIssuedTx(tx, orgId, pgrId)) return;
  await tx
    .delete(pgrGesExposedSnapshots)
    .where(
      and(eq(pgrGesExposedSnapshots.orgId, orgId), eq(pgrGesExposedSnapshots.pgrId, pgrId)),
    );
}

export async function syncExposedSnapshotsTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<void> {
  await freezeExposedSnapshotsIfIssuedTx(tx, orgId, pgrId);
  await releaseExposedSnapshotsIfNotIssuedTx(tx, orgId, pgrId);
}

export async function exposedByGesForPgrTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<Map<string, number>> {
  const live = await liveExposedByGesTx(tx, orgId, pgrId);
  if (!(await isPgrIssuedTx(tx, orgId, pgrId))) {
    return new Map([...live].map(([gesId, value]) => [gesId, value.effective]));
  }
  const frozen = await snapshotExposedByGesTx(tx, orgId, pgrId);
  return new Map(
    [...live].map(([gesId, value]) => [
      gesId,
      frozen.get(gesId)?.effective ?? value.computed,
    ]),
  );
}
