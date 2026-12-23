import "server-only";

import { cache } from "react";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  ACCESS_AREAS,
  allowedAreas,
  type AccessArea,
} from "@/shared/domains/platform/access-scopes";
import {
  deriveCapabilities,
  requiresScopeRead,
  SCOPE_SKIPPED,
  type CapabilityAction,
  type EffectiveCapabilities,
  type ScopeRead,
} from "@/shared/domains/platform/capabilities";
import {
  getOwnAccessAreasAction,
  listAccessScopesAction,
} from "@/shared/server/actions/platform/access-scopes";
import { toDomainRole } from "@/shared/tenant/roles";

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

/**
 * Áreas do menu do layout (`(protected)/layout.tsx`), com a MESMA leitura de escopo das
 * capacidades da página (`readOwnAccessScopes`, `React.cache`): o colaborador lê o escopo uma vez
 * por request, somando layout e página. O owner não lê nada (todas as áreas). O `client` segue a
 * leitura dele (`getOwnAccessAreasAction`): a do escopo da equipe recusa o `client`. Falha →
 * nenhuma área (na dúvida, o menu não oferece).
 */
export async function loadOwnAccessAreas(ctx: CapabilityContext): Promise<AccessArea[]> {
  const role = toDomainRole(ctx.role);
  if (role === "owner") return [...ACCESS_AREAS];
  if (role === "collaborator") {
    const read = await readOwnAccessScopes(ctx.tenantId, ctx.userId);
    return read.status === "ok" ? allowedAreas(role, read.scopes) : [];
  }
  const result = await getOwnAccessAreasAction();
  return result.ok ? result.data : [];
}

/** Atalho para a tela com um único CTA de escrita. */
export async function canPerform(
  ctx: CapabilityContext,
  action: CapabilityAction,
): Promise<boolean> {
  return (await loadEffectiveCapabilities(ctx, [action])).can(action);
}
