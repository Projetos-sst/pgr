import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";

import { isPgrEditLocked } from "@/shared/domains/pgr/pgr-lock";
import { derivePgrSignatureState } from "@/shared/domains/pgr/pgr-signature";
import { ReportUnavailableError } from "@/shared/errors/report-unavailable-error";
import { logTenantEvent } from "@/shared/tenant/audit-log";

import { withOrg, type TenantTransaction } from "../with-org";
import { pgr, pgrFrozenVersions } from "../schema/pgr";
import { signatureRequests } from "../schema/signatures";
import { pgrSnapshotHash } from "@/shared/domains/pgr/pgr-docx/snapshot-hash";

import {
  getPgrGenerationSnapshot,
  readPgrGenerationSnapshotTx,
  type PgrGenerationSnapshot,
} from "./pgr-generation-snapshot";
import { getLatestRequestByTargetTx } from "./signature-requests";

/**
 * Versões congeladas do PGR emitido (NOB-130, migration 0137).
 *
 * O PGR assinado ou publicado é documento fechado: no ato da trava (assinatura ou publicação),
 * na MESMA transação e com a linha do PGR em `FOR UPDATE`, a fonte do documento é gravada em
 * `pgr_frozen_versions`. Toda geração de PGR travado (DOCX, PDF, arquivamento no GED, amostra de
 * revisão, conferência e aprovação) usa a versão congelada, nunca os dados atuais. Reabrir o PGR
 * com uma nova solicitação de assinatura não apaga nada: a próxima trava grava a versão seguinte.
 *
 * PGR travado antes desta migration não tem versão: a primeira leitura grava uma com
 * `reason = 'backfill'` (os dados vigentes nessa data), e o documento diz isso no aviso.
 */

const PGR_TARGET_TYPE = "pgr";

export type PgrFrozenReason = "signed" | "published" | "backfill";

export type PgrFrozenVersionMeta = {
  id: string;
  versionNumber: number;
  reason: PgrFrozenReason;
  signatureRequestId: string | null;
  snapshotSha256: string;
  frozenBy: string | null;
  frozenAt: Date;
};

type PgrLockFacts = {
  locked: boolean;
  /** Identifica o ciclo de trava: a assinatura vigente (ou a publicação sem assinatura). */
  lockKey: string;
  reason: Exclude<PgrFrozenReason, "backfill">;
  signatureRequestId: string | null;
};

const metaColumns = {
  id: pgrFrozenVersions.id,
  versionNumber: pgrFrozenVersions.versionNumber,
  reason: pgrFrozenVersions.reason,
  signatureRequestId: pgrFrozenVersions.signatureRequestId,
  snapshotSha256: pgrFrozenVersions.snapshotSha256,
  frozenBy: pgrFrozenVersions.frozenBy,
  frozenAt: pgrFrozenVersions.frozenAt,
};

function ofPgr(orgId: string, pgrId: string) {
  return and(eq(pgrFrozenVersions.orgId, orgId), eq(pgrFrozenVersions.pgrId, pgrId));
}

const toMeta = (row: Omit<PgrFrozenVersionMeta, "reason"> & { reason: string }) =>
  ({ ...row, reason: row.reason as PgrFrozenReason }) satisfies PgrFrozenVersionMeta;

/**
 * Estado de trava lido na transação. `forUpdate` segura a linha do PGR: serializa com a trava de
 * conteúdo do banco (`FOR SHARE` no gatilho da 0137), então nenhuma escrita entra entre a leitura
 * do estado e o congelamento. `null` = PGR inexistente/invisível no tenant.
 */
async function pgrLockFactsTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
  forUpdate: boolean,
): Promise<PgrLockFacts | null> {
  const query = tx
    .select({ id: pgr.id, publishedAt: pgr.publishedAt })
    .from(pgr)
    .where(and(eq(pgr.orgId, orgId), eq(pgr.id, pgrId)));
  const [head] = forUpdate ? await query.for("update").limit(1) : await query.limit(1);
  if (!head) return null;
  const latest = await getLatestRequestByTargetTx(tx, orgId, PGR_TARGET_TYPE, pgrId);
  const [signed] = await tx
    .select({ id: signatureRequests.id })
    .from(signatureRequests)
    .where(
      and(
        eq(signatureRequests.orgId, orgId),
        eq(signatureRequests.targetType, PGR_TARGET_TYPE),
        eq(signatureRequests.targetId, pgrId),
        eq(signatureRequests.status, "signed"),
      ),
    )
    .orderBy(desc(signatureRequests.createdAt))
    .limit(1);
  const signatureState = derivePgrSignatureState(latest);
  return {
    locked: isPgrEditLocked({ signatureState, publishedAt: head.publishedAt }),
    lockKey: signed ? `signature:${signed.id}` : "published",
    reason: signatureState === "signed" ? "signed" : "published",
    signatureRequestId: signed?.id ?? null,
  };
}

async function versionByKeyTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
  lockKey: string,
) {
  const [row] = await tx
    .select({ ...metaColumns, snapshotJson: pgrFrozenVersions.snapshotJson })
    .from(pgrFrozenVersions)
    .where(and(ofPgr(orgId, pgrId), eq(pgrFrozenVersions.lockKey, lockKey)))
    .limit(1);
  return row ?? null;
}

/**
 * Congela a versão do PGR se ele está travado e o ciclo de trava atual ainda não tem versão.
 * Chamado na mesma transação da assinatura, da assinatura manual e da publicação
 * (`syncExposedSnapshotsTx`), depois do snapshot dos expostos. Idempotente por ciclo
 * (`uq_pgr_frozen_versions_lock_key`).
 */
export async function freezePgrVersionTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
  mode: "lock" | "backfill" = "lock",
): Promise<(PgrFrozenVersionMeta & { snapshotJson: string }) | null> {
  const facts = await pgrLockFactsTx(tx, orgId, pgrId, true);
  if (!facts?.locked) return null;
  const existing = await versionByKeyTx(tx, orgId, pgrId, facts.lockKey);
  if (existing) return { ...toMeta(existing), snapshotJson: existing.snapshotJson };
  const snapshot = await readPgrGenerationSnapshotTx(tx, orgId, pgrId);
  if (!snapshot) return null;
  const [{ next }] = await tx
    .select({
      next: sql<number>`coalesce(max(${pgrFrozenVersions.versionNumber}), 0)::int + 1`,
    })
    .from(pgrFrozenVersions)
    .where(ofPgr(orgId, pgrId));
  const [row] = await tx
    .insert(pgrFrozenVersions)
    .values({
      orgId,
      pgrId,
      versionNumber: next,
      lockKey: facts.lockKey,
      reason: mode === "backfill" ? "backfill" : facts.reason,
      signatureRequestId: facts.signatureRequestId,
      snapshotJson: JSON.stringify(snapshot),
      snapshotSha256: pgrSnapshotHash(snapshot),
      frozenBy: sql`nullif(current_setting('app.current_actor', true), '')`,
    })
    .returning({ ...metaColumns, snapshotJson: pgrFrozenVersions.snapshotJson });
  return { ...toMeta(row), snapshotJson: row.snapshotJson };
}

/**
 * Lê a versão congelada e confere o hash gravado. Só `textVersion.createdAt` é `Date` na fonte
 * (o resto é texto/número/`date` como string), então só ele volta a ser `Date`: o JSON relido
 * produz o mesmo hash. Hash divergente = versão corrompida → nunca gera documento dela.
 */
export function parseFrozenSnapshot(
  orgId: string,
  version: { snapshotJson: string; snapshotSha256: string },
): PgrGenerationSnapshot {
  const snapshot = JSON.parse(version.snapshotJson) as PgrGenerationSnapshot;
  if (snapshot.textVersion?.createdAt)
    snapshot.textVersion.createdAt = new Date(snapshot.textVersion.createdAt);
  if (pgrSnapshotHash(snapshot) !== version.snapshotSha256) {
    logTenantEvent("error", {
      operation: "pgr.frozen_version.integrity",
      outcome: "rejected",
      orgId,
      userId: null,
    });
    throw new ReportUnavailableError();
  }
  return snapshot;
}

/** Histórico das versões congeladas (sem o conteúdo), da mais nova para a mais antiga. */
export async function listPgrFrozenVersions(
  orgId: string,
  pgrId: string,
): Promise<PgrFrozenVersionMeta[]> {
  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select(metaColumns)
      .from(pgrFrozenVersions)
      .where(ofPgr(orgId, pgrId))
      .orderBy(desc(pgrFrozenVersions.versionNumber));
    return rows.map(toMeta);
  });
}

export type PgrDocumentSource = {
  snapshot: PgrGenerationSnapshot;
  /** `null` = PGR editável: a fonte são os dados atuais (prévia). */
  frozen: PgrFrozenVersionMeta | null;
};

/**
 * A fonte do documento do PGR: a versão congelada do ciclo de trava atual quando o PGR está
 * assinado ou publicado; os dados atuais (leitura repeatable read) quando está editável.
 * `null` = PGR inexistente/de outro escritório.
 */
export async function getPgrDocumentSource(
  orgId: string,
  pgrId: string,
): Promise<PgrDocumentSource | null> {
  const frozen = await withOrg(orgId, async (tx) => {
    const facts = await pgrLockFactsTx(tx, orgId, pgrId, false);
    if (!facts) return "missing" as const;
    if (!facts.locked) return null;
    const current = await versionByKeyTx(tx, orgId, pgrId, facts.lockKey);
    if (current) return current;
    const [latest] = await tx
      .select({ id: pgrFrozenVersions.id })
      .from(pgrFrozenVersions)
      .where(ofPgr(orgId, pgrId))
      .limit(1);
    // Sem versão nenhuma: PGR travado antes da 0137 → versão registrada agora, marcada.
    return freezePgrVersionTx(tx, orgId, pgrId, latest ? "lock" : "backfill");
  });
  if (frozen === "missing") return null;
  if (frozen) {
    const { snapshotJson, ...meta } = frozen;
    return {
      snapshot: parseFrozenSnapshot(orgId, {
        snapshotJson,
        snapshotSha256: meta.snapshotSha256,
      }),
      frozen: toMeta(meta),
    };
  }
  const snapshot = await getPgrGenerationSnapshot(orgId, pgrId);
  return snapshot ? { snapshot, frozen: null } : null;
}
