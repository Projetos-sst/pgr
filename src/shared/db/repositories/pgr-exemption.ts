import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type {
  PgrExemptionDeclareValues,
  PgrExemptionEvent,
  PgrExemptionGesExposure,
} from "@/shared/domains/pgr/pgr-exemption";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { companyModules } from "../schema/company-modules";
import { ges } from "../schema/ges";
import {
  companyPgrExemptionDeclarations as events,
  type CompanyPgrExemptionDeclaration,
} from "../schema/pgr-exemption";
import { risks } from "../schema/risks";
import { auditedTenantWrite } from "./audited-write";

async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

export function assertPgrExemptionOwner(ctx: TenantContext) {
  if (ctx.role !== "owner")
    throw new ForbiddenError(
      "Somente o responsável pelo escritório declara ou revoga a dispensa do PGR (ato do empregador).",
    );
}

async function assertCompanyTx(tx: TenantTransaction, orgId: string, companyId: string) {
  const [company] = await tx
    .select({ id: companies.id, riskGrade: companies.riskGrade })
    .from(companies)
    .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
    .limit(1);
  if (!company) throw new NotFoundError();
  const [enabled] = await tx
    .select({ id: companyModules.id })
    .from(companyModules)
    .where(
      and(
        eq(companyModules.orgId, orgId),
        eq(companyModules.companyId, companyId),
        eq(companyModules.module, "pgr"),
        eq(companyModules.enabled, true),
      ),
    )
    .limit(1);
  if (!enabled) throw new ForbiddenError("Serviço não habilitado para esta empresa.");
  return company;
}

export function toPgrExemptionEvent(row: CompanyPgrExemptionDeclaration): PgrExemptionEvent {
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
    .from(events)
    .where(and(eq(events.orgId, orgId), eq(events.companyId, companyId)))
    .orderBy(asc(events.declaredAt), asc(events.id));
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
      .from(events)
      .where(and(eq(events.orgId, orgId), eq(events.companyId, companyId)))
      .orderBy(sql`${events.declaredAt} desc`, sql`${events.id} desc`)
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
      .where(and(eq(ges.orgId, orgId), eq(ges.companyId, companyId)))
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
    actorTx(ctx, async (tx) => {
      await assertCompanyTx(tx, ctx.tenantId, companyId);
      const [row] = await tx
        .insert(events)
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
    actorTx(ctx, async (tx) => {
      await assertCompanyTx(tx, ctx.tenantId, companyId);
      const [row] = await tx
        .insert(events)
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
