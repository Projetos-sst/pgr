import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";

import {
  resolveEffectiveExposed,
  type EffectiveExposed,
} from "@/shared/domains/pgr/exposed-workers";
import { PGR_PARTIAL_SCOPE_EMISSION_MESSAGE } from "@/shared/domains/pgr/pgr-lock";
import { ValidationError } from "@/shared/errors/validation-error";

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
/**
 * NOB-130: congelar (ou descongelar) o PGR é sobre o documento inteiro, mas a RLS do ator só mostra
 * os GES do escopo dele. Um ator com escopo parcial congelaria um documento incompleto, ou apagaria
 * só parte dos expostos congelados. Opção conservadora: recusar a operação; quem cobre todas as
 * unidades do PGR (ou a assinatura pelo link, sem ator) faz a emissão. A contagem do PGR inteiro vem
 * de `pgr_scope_facts` (DEFINER, org da sessão); a do ator, da leitura normal sob RLS.
 */
async function assertActorCoversWholePgrTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
  issued: boolean,
): Promise<void> {
  const [facts] = (await tx.execute(
    sql`select ges_ids, exposed_snapshots from public.pgr_scope_facts(${orgId}, ${pgrId}::uuid)`,
  )) as unknown as { ges_ids: string[] | null; exposed_snapshots: number | null }[];
  const allGes = facts?.ges_ids ?? [];
  if (!issued && (facts?.exposed_snapshots ?? 0) === 0) return;
  if (allGes.length === 0) return;
  const [visible] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(ges)
    .where(and(eq(ges.orgId, orgId), inArray(ges.id, allGes)));
  if ((visible?.n ?? 0) < allGes.length)
    throw new ValidationError(PGR_PARTIAL_SCOPE_EMISSION_MESSAGE);
}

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
  const issued = await isPgrIssuedTx(tx, orgId, pgrId);
  await assertActorCoversWholePgrTx(tx, orgId, pgrId, issued);
  if (issued) {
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
