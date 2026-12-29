import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type {
  PgrExemptionDeclareValues,
  PgrExemptionEvent,
  PgrExemptionGesExposure,
} from "@/shared/domains/pgr/pgr-exemption";

import { withOrg, type TenantTransaction } from "../with-org";
import { ges } from "../schema/ges";
import {
  companyPgrExemptionDeclarations,
  type CompanyPgrExemptionDeclaration,
} from "../schema/pgr-exemption";
import { risks } from "../schema/risks";
import { auditedTenantWrite } from "./audited-write";
import { assertExemptionCompanyTx, exemptionActorTx } from "./exemption-common";
import { currentVersionsOnlyTx } from "./ges-lineage";

export function assertPgrExemptionOwner(ctx: TenantContext) {
  if (ctx.role !== "owner")
    throw new ForbiddenError(
      "Somente o responsável pelo escritório declara ou revoga a dispensa do PGR (ato do empregador).",
    );
}

const assertCompanyTx = (tx: TenantTransaction, orgId: string, companyId: string) =>
  assertExemptionCompanyTx(tx, orgId, companyId, ["pgr"]);

export function toPgrExemptionEvent(
  row: CompanyPgrExemptionDeclaration,
): PgrExemptionEvent {
  return {
    id: row.id,
    kind: row.kind,
    companySize: row.companySize ?? null,
    sizeEvidence: row.sizeEvidence,
    digitalDeclarationOn: row.digitalDeclarationOn,
    digitalDeclarationReference: row.digitalDeclarationReference,
    riskGradeSnapshot: row.riskGradeSnapshot,
    reason: row.reason,
    declaredBy: row.declaredBy,
    declaredAt: new Date(row.declaredAt).toISOString(),
  };
}

async function listEventsTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const rows = await tx
    .select()
    .from(companyPgrExemptionDeclarations)
    .where(
      and(
        eq(companyPgrExemptionDeclarations.orgId, orgId),
        eq(companyPgrExemptionDeclarations.companyId, companyId),
      ),
    )
    .orderBy(
      asc(companyPgrExemptionDeclarations.declaredAt),
      asc(companyPgrExemptionDeclarations.id),
    );
  return rows.map(toPgrExemptionEvent);
}

export async function listPgrExemptionEvents(
  orgId: string,
  companyId: string,
): Promise<PgrExemptionEvent[]> {
  return withOrg(orgId, async (tx) => {
    await assertCompanyTx(tx, orgId, companyId);
    return listEventsTx(tx, orgId, companyId);
  });
}

export async function listLastPgrExemptionEvent(
  orgId: string,
  companyId: string,
): Promise<PgrExemptionEvent | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(companyPgrExemptionDeclarations)
      .where(
        and(
          eq(companyPgrExemptionDeclarations.orgId, orgId),
          eq(companyPgrExemptionDeclarations.companyId, companyId),
        ),
      )
      .orderBy(
        sql`${companyPgrExemptionDeclarations.declaredAt} desc`,
        sql`${companyPgrExemptionDeclarations.id} desc`,
      )
      .limit(1);
    return row ? toPgrExemptionEvent(row) : null;
  });
}

export async function companyRiskGradeForPgrExemption(
  orgId: string,
  companyId: string,
): Promise<number | null> {
  return withOrg(
    orgId,
    async (tx) => (await assertCompanyTx(tx, orgId, companyId)).riskGrade,
  );
}

export async function listCompanyGesExposures(
  orgId: string,
  companyId: string,
): Promise<PgrExemptionGesExposure[]> {
  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({ gesId: ges.id, ges: ges.name, agentType: risks.agentType })
      .from(ges)
      .leftJoin(risks, and(eq(risks.gesId, ges.id), eq(risks.orgId, orgId)))
      .where(
        and(
          eq(ges.orgId, orgId),
          eq(ges.companyId, companyId),
          // Versão anterior substituída pela vigente não descreve mais a exposição atual.
          await currentVersionsOnlyTx(tx, orgId, companyId),
        ),
      )
      .orderBy(asc(ges.name), asc(ges.id));
    const byGes = new Map<string, { ges: string; agentTypes: string[] }>();
    for (const row of rows) {
      const entry = byGes.get(row.gesId) ?? { ges: row.ges, agentTypes: [] };
      if (row.agentType) entry.agentTypes.push(row.agentType);
      byGes.set(row.gesId, entry);
    }
    return [...byGes.values()];
  });
}

export async function insertPgrExemptionDeclaration(
  ctx: TenantContext,
  companyId: string,
  input: PgrExemptionDeclareValues & { riskGradeSnapshot: number },
): Promise<PgrExemptionEvent> {
  assertPgrExemptionOwner(ctx);
  return auditedTenantWrite(ctx.tenantId, "pgr.exemption.declare_rejected", () =>
    exemptionActorTx(ctx, async (tx) => {
      await assertCompanyTx(tx, ctx.tenantId, companyId);
      const [row] = await tx
        .insert(companyPgrExemptionDeclarations)
        .values({
          orgId: ctx.tenantId,
          companyId,
          kind: "declared",
          companySize: input.companySize,
          sizeEvidence: input.sizeEvidence,
          digitalDeclarationOn: input.digitalDeclarationOn,
          digitalDeclarationReference: input.digitalDeclarationReference ?? null,
          riskGradeSnapshot: input.riskGradeSnapshot,
          declaredBy: ctx.userId,
        })
        .returning();
      return toPgrExemptionEvent(row);
    }),
  );
}

export async function insertPgrExemptionRevocation(
  ctx: TenantContext,
  companyId: string,
  input: { reason: string },
): Promise<PgrExemptionEvent> {
  assertPgrExemptionOwner(ctx);
  return auditedTenantWrite(ctx.tenantId, "pgr.exemption.revoke_rejected", () =>
    exemptionActorTx(ctx, async (tx) => {
      await assertCompanyTx(tx, ctx.tenantId, companyId);
      const [row] = await tx
        .insert(companyPgrExemptionDeclarations)
        .values({
          orgId: ctx.tenantId,
          companyId,
          kind: "revoked",
          reason: input.reason,
          declaredBy: ctx.userId,
        })
        .returning();
      return toPgrExemptionEvent(row);
    }),
  );
}
