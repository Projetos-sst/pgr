import "server-only";

import type { PgTransaction } from "drizzle-orm/pg-core";

import { logTenantEvent, safeErrorMessage } from "@/shared/tenant/audit-log";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FactTx = PgTransaction<any, any, any>;

export type FactRead<T> = { ok: true; value: T } | { ok: false };

/**
 * Lê um grupo de fatos da Trilha num SAVEPOINT da mesma transação: se uma consulta do grupo
 * falhar, o banco volta ao savepoint e os outros grupos continuam válidos (a falha de um grupo
 * nunca zera os outros). A falha é registrada e devolvida como `ok:false`, nunca como 0.
 */
export async function readFactGroup<T>(
  tx: FactTx,
  group: string,
  read: (sp: FactTx) => Promise<T>,
  operation = "platform.onboarding.facts",
): Promise<FactRead<T>> {
  try {
    return { ok: true, value: await tx.transaction((sp) => read(sp as FactTx)) };
  } catch (error) {
    logTenantEvent("error", {
      operation,
      outcome: "rejected",
      reason: `fact_group_${group}`,
      error: safeErrorMessage(error),
    });
    return { ok: false };
  }
}
