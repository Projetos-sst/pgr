import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import { NotFoundError } from "@/shared/errors/not-found-error";
import type {
  PcmsoExemptionDeclareValues,
  PcmsoExemptionEvent,
} from "@/shared/domains/medicine/pcmso-exemption";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { companyModules } from "../schema/company-modules";
import {
  companyPcmsoExemptionDeclarations as events,
  type CompanyPcmsoExemptionDeclaration,
} from "../schema/pcmso-exemption";
import { auditedTenantWrite } from "./audited-write";

/**
 * Declarações de dispensa do PCMSO (NOB-110, F6c1). Só inclusão; a situação é derivada na leitura
 * (`pcmsoExemptionState`). A dispensa interessa ao PGR e à Medicina: basta um dos dois serviços.
 * A escrita é do owner: a policy confere owner + autoria e o gatilho confere o GR do cadastro,
 * calcula a vigência e só deixa revogar declaração em vigor.
 */

async function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

export function assertPcmsoExemptionOwner(ctx: TenantContext) {
  if (ctx.role !== "owner")
    throw new ForbiddenError(
      "Somente o responsável pelo escritório declara ou revoga a dispensa do PCMSO (ato do empregador).",
    );
}

/** Empresa do tenant com Medicina ou PGR habilitado; devolve o GR do cadastro. */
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
        sql`${companyModules.module} in ('medicine', 'pgr')`,
        eq(companyModules.enabled, true),
      ),
    )
    .limit(1);
  if (!enabled) throw new ForbiddenError("Serviço não habilitado para esta empresa.");
  return company;
}

export function toExemptionEvent(
  row: CompanyPcmsoExemptionDeclaration,
): PcmsoExemptionEvent {
  return {
    id: row.id,
    kind: row.kind,
    companySize: row.companySize ?? null,
    sizeEvidence: row.sizeEvidence,
    digitalDeclarationOn: row.digitalDeclarationOn,
    digitalDeclarationReference: row.digitalDeclarationReference,
    riskGradeSnapshot: row.riskGradeSnapshot,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    reason: row.reason,
    declaredBy: row.declaredBy,
    declaredAt: new Date(row.declaredAt).toISOString(),
  };
}

/** Histórico da empresa, do mais antigo ao mais recente. */
export async function listPcmsoExemptionEvents(
  ctx: TenantContext,
  companyId: string,
): Promise<PcmsoExemptionEvent[]> {
  return actorTx(ctx, async (tx) => {
    await assertCompanyTx(tx, ctx.tenantId, companyId);
    const rows = await tx
      .select()
      .from(events)
      .where(and(eq(events.orgId, ctx.tenantId), eq(events.companyId, companyId)))
      .orderBy(asc(events.declaredAt), asc(events.id));
    return rows.map(toExemptionEvent);
  });
}

/** GR do cadastro (para conferir as condições antes de gravar). */
export async function companyRiskGradeForExemption(
  ctx: TenantContext,
  companyId: string,
): Promise<number | null> {
  return actorTx(
    ctx,
    async (tx) => (await assertCompanyTx(tx, ctx.tenantId, companyId)).riskGrade,
  );
}

export async function insertPcmsoExemptionDeclaration(
  ctx: TenantContext,
  companyId: string,
  input: PcmsoExemptionDeclareValues & {
    riskGradeSnapshot: number;
    riskBasisSnapshot: Record<string, unknown>;
    validFrom: string;
    validUntil: string;
  },
): Promise<PcmsoExemptionEvent> {
  assertPcmsoExemptionOwner(ctx);
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.pcmso_exemption.declare_rejected",
    () =>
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
            riskBasisSnapshot: input.riskBasisSnapshot,
            // O gatilho recalcula a vigência no banco (dia da gravação, 12 meses).
            validFrom: input.validFrom,
            validUntil: input.validUntil,
            declaredBy: ctx.userId,
          })
          .returning();
        return toExemptionEvent(row);
      }),
  );
}

export async function insertPcmsoExemptionRevocation(
  ctx: TenantContext,
  companyId: string,
  input: { reason: string; validFrom: string },
): Promise<PcmsoExemptionEvent> {
  assertPcmsoExemptionOwner(ctx);
  return auditedTenantWrite(
    ctx.tenantId,
    "medicine.pcmso_exemption.revoke_rejected",
    () =>
      actorTx(ctx, async (tx) => {
        await assertCompanyTx(tx, ctx.tenantId, companyId);
        const [row] = await tx
          .insert(events)
          .values({
            orgId: ctx.tenantId,
            companyId,
            kind: "revoked",
            reason: input.reason,
            validFrom: input.validFrom,
            declaredBy: ctx.userId,
          })
          .returning();
        return toExemptionEvent(row);
      }),
  );
}
