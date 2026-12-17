import "server-only";

import { and, eq } from "drizzle-orm";

import { withOrg } from "../with-org";
import { inspections } from "../schema/inspections";
import { pgr } from "../schema/pgr";
import { serviceOrders } from "../schema/service-orders";

/** Alvos de assinatura com escopo do ator na própria linha (policies `*_actor_scope`). */
export const SCOPED_SIGNATURE_TARGETS = {
  pgr,
  inspection: inspections,
  service_order: serviceOrders,
} as const;
export type ScopedSignatureTarget = keyof typeof SCOPED_SIGNATURE_TARGETS;

export function isScopedSignatureTarget(value: string): value is ScopedSignatureTarget {
  return Object.prototype.hasOwnProperty.call(SCOPED_SIGNATURE_TARGETS, value);
}

/**
 * A sessão enxerga a linha do alvo? Leitura sob `withOrg` (tenant + ator): a RLS da tabela do alvo
 * decide (empresa/obra/módulo). Só o id volta — nenhum dado do alvo sai daqui.
 */
export async function isSignatureTargetVisible(
  orgId: string,
  targetType: ScopedSignatureTarget,
  targetId: string,
): Promise<boolean> {
  const table = SCOPED_SIGNATURE_TARGETS[targetType];
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.orgId, orgId), eq(table.id, targetId)))
      .limit(1);
    return !!row;
  });
}
