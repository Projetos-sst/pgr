import "server-only";

import { and, eq, sql } from "drizzle-orm";

import {
  resolveEffectiveExposed,
  type EffectiveExposed,
} from "@/shared/domains/pgr/exposed-workers";

import type { TenantTransaction } from "../with-org";
import { ges } from "../schema/ges";
import { gesJobRoles } from "../schema/ges-job-roles";
import { pgr, pgrGes, pgrGesExposedSnapshots } from "../schema/pgr";
import { freezePgrVersionTx } from "./pgr-frozen-versions";
import { isPgrIssuedTx, PGR_TARGET_TYPE } from "./pgr-issued";

export type PgrGesExposed = { computed: number; effective: number };

type LiveExposed = EffectiveExposed & { reason: string | null };

async function liveExposedByGesTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<Map<string, LiveExposed>> {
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
    .select({
      gesId: pgrGesExposedSnapshots.gesId,
      computed: pgrGesExposedSnapshots.computed,
      effective: pgrGesExposedSnapshots.effective,
    })
    .from(pgrGesExposedSnapshots)
    .where(
      and(
        eq(pgrGesExposedSnapshots.orgId, orgId),
        eq(pgrGesExposedSnapshots.pgrId, pgrId),
      ),
    );
  return new Map(
    rows.map((row) => [row.gesId, { computed: row.computed, effective: row.effective }]),
  );
}

async function freezeExposedSnapshotsTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<void> {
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

/**
 * Sincroniza o que fica congelado no PGR emitido, na transação da assinatura, da assinatura
 * manual, da publicação, da nova solicitação e da aprovação. Primeiro segura a linha do PGR
 * (`FOR UPDATE`): a trava de conteúdo do banco (0137) usa `FOR SHARE` na mesma linha, então uma
 * escrita em andamento termina antes (e entra na versão) ou espera e é recusada depois.
 */
export async function syncExposedSnapshotsTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<void> {
  await tx
    .select({ id: pgr.id })
    .from(pgr)
    .where(and(eq(pgr.orgId, orgId), eq(pgr.id, pgrId)))
    .for("update")
    .limit(1);
  if (await isPgrIssuedTx(tx, orgId, pgrId)) {
    await freezeExposedSnapshotsTx(tx, orgId, pgrId);
    await freezePgrVersionTx(tx, orgId, pgrId);
    return;
  }
  await tx
    .delete(pgrGesExposedSnapshots)
    .where(
      and(
        eq(pgrGesExposedSnapshots.orgId, orgId),
        eq(pgrGesExposedSnapshots.pgrId, pgrId),
      ),
    );
}

export async function syncExposedSnapshotsForTargetTx(
  tx: TenantTransaction,
  orgId: string,
  target: { targetType: string; targetId?: string | null },
): Promise<void> {
  if (target.targetType !== PGR_TARGET_TYPE || !target.targetId) return;
  await syncExposedSnapshotsTx(tx, orgId, target.targetId);
}

export async function exposedByGesForPgrTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<Map<string, PgrGesExposed>> {
  const live = await liveExposedByGesTx(tx, orgId, pgrId);
  if (!(await isPgrIssuedTx(tx, orgId, pgrId))) {
    return new Map(
      [...live].map(([gesId, value]) => [
        gesId,
        { computed: value.computed, effective: value.effective },
      ]),
    );
  }
  const frozen = await snapshotExposedByGesTx(tx, orgId, pgrId);
  return new Map(
    [...live].map(([gesId, value]) => [
      gesId,
      frozen.get(gesId) ?? { computed: value.computed, effective: value.computed },
    ]),
  );
}
