import "server-only";

import { cache } from "react";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  deriveCapabilities,
  requiresScopeRead,
  SCOPE_SKIPPED,
  type CapabilityAction,
  type EffectiveCapabilities,
  type ScopeRead,
} from "@/shared/domains/platform/capabilities";
import { listAccessScopesAction } from "@/shared/server/actions/platform/access-scopes";

export type CapabilityContext = Pick<TenantContext, "tenantId" | "userId" | "role">;

/**
 * Escopo do próprio colaborador, lido no máximo uma vez por request (`React.cache`), por
 * mais CTAs que a tela tenha. A chave é org + usuário —
 * nada sobrevive ao request nem passa de um tenant a outro (sem `localStorage`). A action
 * resolve o tenant da sessão e devolve `ok:false` em qualquer falha, que aqui vira `failed`.
 */
export const readOwnAccessScopes = cache(
  async (tenantId: string, userId: string): Promise<ScopeRead> => {
    const result = await listAccessScopesAction(userId);
    return result.ok ? { status: "ok", scopes: result.data } : { status: "failed" };
  },
);

/**
 * Capacidades efetivas sob demanda (§10): o escopo só é lido quando alguma das ações
 * pedidas depende dele (colaborador + empresa/área). O owner não consulta nada. Ação que
 * não foi pedida aqui e depende do escopo responde `false` (não confirmada).
 */
export async function loadEffectiveCapabilities(
  ctx: CapabilityContext,
  actions: readonly CapabilityAction[],
): Promise<EffectiveCapabilities> {
  const needsScope = actions.some((action) => requiresScopeRead(ctx.role, action));
  const read = needsScope
    ? await readOwnAccessScopes(ctx.tenantId, ctx.userId)
    : SCOPE_SKIPPED;
  return deriveCapabilities(ctx.role, read);
}

/** Atalho para a tela com um único CTA de escrita. */
export async function canPerform(
  ctx: CapabilityContext,
  action: CapabilityAction,
): Promise<boolean> {
  return (await loadEffectiveCapabilities(ctx, [action])).can(action);
}
