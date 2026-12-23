import "server-only";

import { and, asc, eq } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import type {
  PcmsoExemptionDeclareValues,
  PcmsoExemptionEvent,
} from "@/shared/domains/medicine/pcmso-exemption";

import type { TenantTransaction } from "../with-org";
import {
  companyPcmsoExemptionDeclarations as events,
  type CompanyPcmsoExemptionDeclaration,
} from "../schema/pcmso-exemption";
import { auditedTenantWrite } from "./audited-write";
import { assertExemptionCompanyTx, exemptionActorTx } from "./exemption-common";

export function assertPcmsoExemptionOwner(ctx: TenantContext) {
  if (ctx.role !== "owner")
    throw new ForbiddenError(
      "Somente o responsável pelo escritório declara ou revoga a dispensa do PCMSO (ato do empregador).",
    );
}

const assertCompanyTx = (tx: TenantTransaction, orgId: string, companyId: string) =>
  assertExemptionCompanyTx(tx, orgId, companyId, ["medicine", "pgr"]);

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
  return exemptionActorTx(ctx, async (tx) => {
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
  return exemptionActorTx(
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
      exemptionActorTx(ctx, async (tx) => {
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
      exemptionActorTx(ctx, async (tx) => {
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
