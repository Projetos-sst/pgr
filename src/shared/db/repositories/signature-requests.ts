import "server-only";

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { SignatureMethodValue } from "@/shared/domains/signatures/types";

import { withOrg, type TenantTransaction } from "../with-org";
import { withSignatureToken } from "../with-signature-token";
import {
  signatureRequests,
  signatureCaptures,
  type SignatureRequest,
} from "../schema/signatures";
import { auditedTenantWrite } from "./audited-write";
import { pgr } from "../schema/pgr";
import { syncExposedSnapshotsForTargetTx } from "./pgr-ges-exposed-snapshots";

const AUDIT_OP = "signatures.write_rejected";

export type CreateRequestInput = {
  targetType: string;
  targetId?: string;
  tokenHash: string;
  payload: unknown;
  expiresAt: Date;
};

export async function createRequest(
  orgId: string,
  input: CreateRequestInput,
): Promise<{ id: string }> {
  return auditedTenantWrite(orgId, AUDIT_OP, () =>
    withOrg(orgId, async (tx) => {
      const [row] = await tx
        .insert(signatureRequests)
        .values({
          orgId,
          targetType: input.targetType,
          targetId: input.targetId ?? null,
          tokenHash: input.tokenHash,
          payload: input.payload,
          expiresAt: input.expiresAt,
        })
        .returning({ id: signatureRequests.id });
      await syncExposedSnapshotsForTargetTx(tx, orgId, input);
      return row;
    }),
  );
}

/** Contagem derivada por mês corrente (gate de quota free). Sem contador/cron. */
export async function countRequestsInCurrentMonth(orgId: string): Promise<number> {
  return withOrg(orgId, async (tx) => {
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(signatureRequests)
      .where(
        and(
          eq(signatureRequests.orgId, orgId),
          sql`${signatureRequests.createdAt} >= date_trunc('month', now())`,
        ),
      );
    return total;
  });
}

export type RequestStatusRow = {
  status: SignatureRequest["status"];
  expiresAt: Date;
  signedAt: Date | null;
  /** Alvo da solicitação: a camada de servidor confere se a sessão enxerga o alvo (NOB-110). */
  targetType: string;
  targetId: string | null;
};

export type LatestRequestRow = {
  id: string;
  status: SignatureRequest["status"];
  expiresAt: Date;
  signedAt: Date | null;
  signerName: string | null;
};

/**
 * Solicitação mais recente de um alvo (`target_type`+`target_id`) no tenant. Servida pelo índice
 * `idx_signature_requests_target`. Leitura → sem `auditedTenantWrite`. **Nunca** devolve token/hash.
 */
export async function getLatestRequestsByTargetsTx(
  tx: TenantTransaction,
  orgId: string,
  targetType: string,
  targetIds: readonly string[],
): Promise<Map<string, LatestRequestRow>> {
  const byTarget = new Map<string, LatestRequestRow>();
  if (targetIds.length === 0) return byTarget;
  const rows = await tx
    .selectDistinctOn([signatureRequests.targetId], {
      targetId: signatureRequests.targetId,
      id: signatureRequests.id,
      status: signatureRequests.status,
      expiresAt: signatureRequests.expiresAt,
      signedAt: signatureCaptures.signedAt,
      signerName: signatureCaptures.signerName,
    })
    .from(signatureRequests)
    .leftJoin(signatureCaptures, eq(signatureCaptures.requestId, signatureRequests.id))
    .where(
      and(
        eq(signatureRequests.orgId, orgId),
        eq(signatureRequests.targetType, targetType),
        inArray(signatureRequests.targetId, [...targetIds]),
      ),
    )
    .orderBy(signatureRequests.targetId, desc(signatureRequests.createdAt));
  for (const { targetId, ...row } of rows) if (targetId) byTarget.set(targetId, row);
  return byTarget;
}

export async function getLatestRequestByTargetTx(
  tx: TenantTransaction,
  orgId: string,
  targetType: string,
  targetId: string,
): Promise<LatestRequestRow | null> {
  const [row] = await tx
    .select({
      id: signatureRequests.id,
      status: signatureRequests.status,
      expiresAt: signatureRequests.expiresAt,
      signedAt: signatureCaptures.signedAt,
      signerName: signatureCaptures.signerName,
    })
    .from(signatureRequests)
    .leftJoin(signatureCaptures, eq(signatureCaptures.requestId, signatureRequests.id))
    .where(
      and(
        eq(signatureRequests.orgId, orgId),
        eq(signatureRequests.targetType, targetType),
        eq(signatureRequests.targetId, targetId),
      ),
    )
    .orderBy(desc(signatureRequests.createdAt))
    .limit(1);
  return row ?? null;
}

export async function getLatestRequestByTarget(
  orgId: string,
  targetType: string,
  targetId: string,
): Promise<LatestRequestRow | null> {
  return withOrg(orgId, (tx) =>
    getLatestRequestByTargetTx(tx, orgId, targetType, targetId),
  );
}

export async function getRequestStatusById(
  orgId: string,
  id: string,
): Promise<RequestStatusRow | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        status: signatureRequests.status,
        expiresAt: signatureRequests.expiresAt,
        signedAt: signatureCaptures.signedAt,
        targetType: signatureRequests.targetType,
        targetId: signatureRequests.targetId,
      })
      .from(signatureRequests)
      .leftJoin(signatureCaptures, eq(signatureCaptures.requestId, signatureRequests.id))
      .where(and(eq(signatureRequests.orgId, orgId), eq(signatureRequests.id, id)))
      .limit(1);
    return row ?? null;
  });
}

/**
 * Leitura pública via policy de capability: retorna a única linha cujo token o
 * cliente possui (ou null). O tenant é derivado daqui (`org_id`), nunca do cliente.
 */
export async function getRequestByToken(
  rawToken: string,
): Promise<SignatureRequest | null> {
  return withSignatureToken(rawToken, async (tx) => {
    const [row] = await tx.select().from(signatureRequests).limit(1);
    return row ?? null;
  });
}

type CaptureInput = {
  requestId: string;
  imageData: string;
  signerName: string;
  method: SignatureMethodValue;
};

/**
 * Consome o token (UPDATE atômico `WHERE used_at IS NULL` — guarda de uso único /
 * corrida) e grava a captura 1:1. Retorna false se o pedido já foi usado/não existe
 * no tenant. Roda em `withOrg(orgId)` (policy de tenant) após o token resolver o org.
 */
export async function consumeAndCapture(
  orgId: string,
  input: CaptureInput,
): Promise<boolean> {
  return auditedTenantWrite(orgId, AUDIT_OP, () =>
    withOrg(orgId, async (tx) => {
      await lockPgrTargetFirstTx(tx, orgId, input.requestId);
      const consumed = await tx
        .update(signatureRequests)
        .set({ status: "signed", usedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(signatureRequests.orgId, orgId),
            eq(signatureRequests.id, input.requestId),
            isNull(signatureRequests.usedAt),
          ),
        )
        .returning({
          id: signatureRequests.id,
          targetType: signatureRequests.targetType,
          targetId: signatureRequests.targetId,
        });
      if (consumed.length === 0) return false;
      await tx.insert(signatureCaptures).values({
        orgId,
        requestId: input.requestId,
        imageData: input.imageData,
        signerName: input.signerName,
        method: input.method,
      });
      await syncExposedSnapshotsForTargetTx(tx, orgId, consumed[0]);
      return true;
    }),
  );
}

/**
 * Ordem de travas da assinatura de PGR (integração 29/12): a linha do `pgr` vem ANTES da linha do
 * pedido. A trava da exclusão do inventário (0138) segura o `pgr` em FOR SHARE e depois os pedidos de
 * assinatura do PGR; se a assinatura travasse o pedido (UPDATE) e só então o `pgr` (FOR UPDATE, em
 * `syncExposedSnapshotsTx`), as duas transações poderiam se esperar (deadlock 40P01). Aqui o alvo é
 * lido sem travar e, se for um PGR, a linha dele é travada primeiro. Outros alvos não mudam.
 */
async function lockPgrTargetFirstTx(
  tx: TenantTransaction,
  orgId: string,
  requestId: string,
): Promise<void> {
  const [target] = await tx
    .select({
      targetType: signatureRequests.targetType,
      targetId: signatureRequests.targetId,
    })
    .from(signatureRequests)
    .where(and(eq(signatureRequests.orgId, orgId), eq(signatureRequests.id, requestId)))
    .limit(1);
  if (target?.targetType !== "pgr" || !target.targetId) return;
  await tx
    .select({ id: pgr.id })
    .from(pgr)
    .where(and(eq(pgr.orgId, orgId), eq(pgr.id, target.targetId)))
    .for("update")
    .limit(1);
}

export type ManualCaptureInput = { requestId: string; signerName: string };

/** Assinatura manual (fallback interno). Mesma guarda de uso único. */
export async function signManually(
  orgId: string,
  input: ManualCaptureInput,
): Promise<boolean> {
  return consumeAndCapture(orgId, {
    requestId: input.requestId,
    imageData: MANUAL_CAPTURE_SENTINEL,
    signerName: input.signerName,
    method: "manual",
  });
}

/** Sentinela para captura manual (sem imagem digital). */
export const MANUAL_CAPTURE_SENTINEL = "manual:no-image";
