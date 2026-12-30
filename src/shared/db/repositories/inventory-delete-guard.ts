import "server-only";

import { ForbiddenError } from "@/shared/auth/errors";
import { AlreadySignedError } from "@/shared/errors/already-signed-error";

/**
 * Travas da exclusão lógica de GES e de risco no banco (0138, `ges_inventory_delete_guard`, dentro
 * das RPCs `soft_delete_ges`/`soft_delete_risk`). O banco confere todos os PGRs da organização
 * ligados ao GES, sem a RLS de escopo do ator, com os PGRs travados na mesma transação. A conferência
 * da aplicação (`classifyGesPgrsTx`, sob a RLS do ator) continua como falha antecipada com a lista
 * dos PGRs que o ator enxerga; a fonte da verdade é a RPC.
 */
export const PGR_ISSUED_INVENTORY_GUARD = "pgr_issued_inventory_guard";
export const PGR_OUT_OF_SCOPE_INVENTORY_GUARD = "pgr_out_of_scope_inventory_guard";

export const INVENTORY_IN_OUT_OF_SCOPE_PGR_MESSAGE =
  "Este GES também está em PGR de unidade ou empresa fora do seu acesso. A exclusão fica com quem tem acesso a todos os PGRs em que ele está.";

const MAX_CAUSE_DEPTH = 5;

function guardConstraint(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH && current; depth += 1) {
    if (typeof current !== "object") return null;
    const pg = current as { constraint_name?: unknown; cause?: unknown };
    if (
      pg.constraint_name === PGR_ISSUED_INVENTORY_GUARD ||
      pg.constraint_name === PGR_OUT_OF_SCOPE_INVENTORY_GUARD
    )
      return pg.constraint_name;
    current = pg.cause;
  }
  return null;
}

/** Traduz a recusa do banco para o erro de domínio; outro erro volta como veio. */
export function inventoryDeleteGuardError(
  error: unknown,
  issuedMessage: string,
): unknown {
  const constraint = guardConstraint(error);
  if (constraint === PGR_ISSUED_INVENTORY_GUARD)
    return new AlreadySignedError(issuedMessage);
  if (constraint === PGR_OUT_OF_SCOPE_INVENTORY_GUARD)
    return new ForbiddenError(INVENTORY_IN_OUT_OF_SCOPE_PGR_MESSAGE);
  return error;
}
