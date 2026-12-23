import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import {
  listFinalIssues,
  reduceApprovalReview,
} from "@/shared/domains/pgr/document-approval";
import { isPgrIssued } from "@/shared/domains/pgr/pgr-issued";
import { derivePgrSignatureState } from "@/shared/domains/pgr/pgr-signature";
import type { PgrRef } from "@/shared/domains/pgr/risk-dependents";
import { AlreadySignedError } from "@/shared/errors/already-signed-error";

import type { TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { ges } from "../schema/ges";
import { pgr, pgrGes } from "../schema/pgr";
import { workUnits } from "../schema/work-units";
import { listApprovalEventsByPgrsTx } from "./pgr-document-approvals";
import { getLatestRequestsByTargetsTx } from "./signature-requests";

export const PGR_TARGET_TYPE = "pgr";

export type GesPgrs = { issued: PgrRef[]; drafts: PgrRef[] };

type PgrPublication = { id: string; publishedAt: Date | null };

export async function issuedPgrIdsTx(
  tx: TenantTransaction,
  orgId: string,
  pgrs: readonly PgrPublication[],
): Promise<Set<string>> {
  const ids = pgrs.map((row) => row.id);
  const latest = await getLatestRequestsByTargetsTx(tx, orgId, PGR_TARGET_TYPE, ids);
  const events = await listApprovalEventsByPgrsTx(tx, orgId, ids);
  const issued = pgrs.filter((row) => {
    const pgrEvents = events.get(row.id) ?? [];
    return isPgrIssued({
      signatureState: derivePgrSignatureState(latest.get(row.id) ?? null),
      publishedAt: row.publishedAt,
      review: reduceApprovalReview(pgrEvents),
      finalIssues: listFinalIssues(pgrEvents),
    });
  });
  return new Set(issued.map((row) => row.id));
}

export async function classifyGesPgrsTx(
  tx: TenantTransaction,
  orgId: string,
  gesId: string,
): Promise<GesPgrs> {
  const rows = await tx
    .select({
      id: pgr.id,
      company: companies.razaoSocial,
      workUnit: workUnits.name,
      issuedAt: pgr.issuedAt,
      publishedAt: pgr.publishedAt,
    })
    .from(pgrGes)
    .innerJoin(pgr, and(eq(pgr.id, pgrGes.pgrId), eq(pgr.orgId, orgId)))
    .innerJoin(
      companies,
      and(eq(companies.id, pgr.companyId), eq(companies.orgId, orgId)),
    )
    .leftJoin(
      workUnits,
      and(eq(workUnits.id, pgr.workUnitId), eq(workUnits.orgId, orgId)),
    )
    .where(and(eq(pgrGes.orgId, orgId), eq(pgrGes.gesId, gesId)))
    .orderBy(asc(companies.razaoSocial), asc(workUnits.name), asc(pgr.issuedAt));

  const issuedIds = await issuedPgrIdsTx(tx, orgId, rows);
  const refs = rows.map(({ publishedAt: _publishedAt, ...ref }) => ref);
  return {
    issued: refs.filter((ref) => issuedIds.has(ref.id)),
    drafts: refs.filter((ref) => !issuedIds.has(ref.id)),
  };
}

export async function issuedPgrIdsOfScopeTx(
  tx: TenantTransaction,
  orgId: string,
  scope: { companyId: string } | { workUnitId: string },
): Promise<Set<string>> {
  const scopeFilter =
    "companyId" in scope
      ? eq(pgr.companyId, scope.companyId)
      : inArray(
          pgr.id,
          tx
            .select({ id: pgrGes.pgrId })
            .from(pgrGes)
            .innerJoin(ges, eq(ges.id, pgrGes.gesId))
            .where(and(eq(pgrGes.orgId, orgId), eq(ges.workUnitId, scope.workUnitId))),
        );
  const rows = await tx
    .select({ id: pgr.id, publishedAt: pgr.publishedAt })
    .from(pgr)
    .where(and(eq(pgr.orgId, orgId), scopeFilter));
  return issuedPgrIdsTx(tx, orgId, rows);
}

const SCOPE_WITH_ISSUED_PGR_MESSAGE =
  "Há PGR emitido ou vigente com GES deste cadastro. O inventário fica guardado: altere a situação para inativa.";

export async function assertScopeWithoutIssuedPgrTx(
  tx: TenantTransaction,
  orgId: string,
  scope: { companyId: string } | { workUnitId: string },
): Promise<void> {
  const issued = await issuedPgrIdsOfScopeTx(tx, orgId, scope);
  if (issued.size > 0) throw new AlreadySignedError(SCOPE_WITH_ISSUED_PGR_MESSAGE);
}

export async function isPgrIssuedTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: pgr.id, publishedAt: pgr.publishedAt })
    .from(pgr)
    .where(and(eq(pgr.orgId, orgId), eq(pgr.id, pgrId)))
    .limit(1);
  return (await issuedPgrIdsTx(tx, orgId, rows)).has(pgrId);
}
