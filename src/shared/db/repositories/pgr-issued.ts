import "server-only";

import { and, asc, eq } from "drizzle-orm";

import {
  listFinalIssues,
  reduceApprovalReview,
} from "@/shared/domains/pgr/document-approval";
import { isPgrIssued, type PgrIssuedFacts } from "@/shared/domains/pgr/pgr-issued";
import { derivePgrSignatureState } from "@/shared/domains/pgr/pgr-signature";
import type { PgrRef } from "@/shared/domains/pgr/risk-dependents";

import type { TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { pgr, pgrGes } from "../schema/pgr";
import { workUnits } from "../schema/work-units";
import { listApprovalEventsTx } from "./pgr-document-approvals";
import { getLatestRequestByTargetTx } from "./signature-requests";

const PGR_TARGET_TYPE = "pgr";

export type GesPgrs = { issued: PgrRef[]; drafts: PgrRef[] };

async function loadIssuedFacts(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
  publishedAt: Date | null,
): Promise<PgrIssuedFacts> {
  const latest = await getLatestRequestByTargetTx(tx, orgId, PGR_TARGET_TYPE, pgrId);
  const events = await listApprovalEventsTx(tx, orgId, pgrId);
  return {
    signatureState: derivePgrSignatureState(latest),
    publishedAt,
    review: reduceApprovalReview(events),
    finalIssues: listFinalIssues(events),
  };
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

  const result: GesPgrs = { issued: [], drafts: [] };
  for (const { publishedAt, ...ref } of rows) {
    const facts = await loadIssuedFacts(tx, orgId, ref.id, publishedAt);
    (isPgrIssued(facts) ? result.issued : result.drafts).push(ref);
  }
  return result;
}

export async function isPgrIssuedTx(
  tx: TenantTransaction,
  orgId: string,
  pgrId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ publishedAt: pgr.publishedAt })
    .from(pgr)
    .where(and(eq(pgr.orgId, orgId), eq(pgr.id, pgrId)))
    .limit(1);
  if (!row) return false;
  return isPgrIssued(await loadIssuedFacts(tx, orgId, pgrId, row.publishedAt));
}
