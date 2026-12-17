import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { readPending, type PendingReader } from "@/shared/db/repositories/pending-items";
import { ACCESS_AREAS, allowedAreas } from "@/shared/domains/platform/access-scopes";
import type {
  PendingItemsView,
  PendingOverview,
} from "@/shared/domains/platform/pending-items";
import {
  buildPendingViews,
  planPendingProviders,
  type PendingPlan,
  type PendingProviderKey,
  type PendingProviderView,
  type PendingRead,
} from "@/shared/domains/platform/pending-providers";
import { notificationKeysFromExistence } from "@/shared/domains/platform/notifications";
import { officeTrailViewer } from "@/shared/domains/platform/onboarding";
import { logTenantEvent, safeErrorMessage } from "@/shared/tenant/audit-log";
import { toDomainRole } from "@/shared/tenant/roles";

/**
 * Quem pede e o que ler (também o dashboard, §17: mesmo plano, mesmos números). Papel e usuário vêm da sessão (`ctx`), nunca de input. O administrador
 * nunca é restrito por escopo; só o colaborador lê as próprias áreas (como na Trilha). Se essa
 * leitura falhar, os provedores com área viram erro (nunca somem, nunca viram 0).
 */
export async function planPendingFor(
  ctx: TenantContext,
  reader: PendingReader,
): Promise<PendingPlan> {
  const role = toDomainRole(ctx.role);
  if (role === "owner")
    return planPendingProviders(officeTrailViewer(role, [...ACCESS_AREAS]), true);
  if (role !== "collaborator")
    return planPendingProviders(officeTrailViewer(role, []), true);
  const scope = await reader.scopeAreas();
  const areas = scope.ok
    ? allowedAreas(
        role,
        scope.value.map((area) => ({ area })),
      )
    : [];
  return planPendingProviders(officeTrailViewer(role, areas), scope.ok);
}

/** Um savepoint por provedor visível, em série (uma conexão, pool `max:1`). */
async function loadViews(
  ctx: TenantContext,
  reader: PendingReader,
): Promise<PendingProviderView[]> {
  const plan = await planPendingFor(ctx, reader);
  const reads = new Map<PendingProviderKey, PendingRead>();
  for (const provider of plan.load)
    reads.set(provider.key, await reader.counts(provider.key));
  return buildPendingViews(plan, reads);
}

/**
 * Pendências da sessão (página `/pending-items` e Notificações): um item por provedor visível,
 * numa transação. Um provedor com falha vira `status: "error"` só nele.
 */
export async function getPendingOverview(ctx: TenantContext): Promise<PendingOverview> {
  return readPending(ctx.tenantId, ctx.userId, async (reader) => ({
    providers: await loadViews(ctx, reader),
  }));
}

/**
 * Resposta de `GET /api/v1/pending-items` e de `getPendingItemsAction`: os grupos legados de
 * antes (top 5) + `providers[]` (só acréscimo), na MESMA transação. Os grupos legados mantêm o
 * comportamento de antes: se a leitura deles falhar, a requisição falha (nunca lista vazia falsa).
 */
export async function getPendingItems(ctx: TenantContext): Promise<PendingItemsView> {
  return readPending(ctx.tenantId, ctx.userId, async (reader) => {
    const providers = await loadViews(ctx, reader);
    const groups = await reader.legacyGroups();
    return { ...groups, providers };
  });
}

/** Sino do header: quais provedores têm algo (chaves) e se a leitura falhou. */
export type NotificationsBadge = {
  /** Chaves dos avisos com pendência — as MESMAS de `/notifications` (inclusive as de antes da P9). */
  keys: string[];
  /** A leitura falhou (ou parte dela não pôde ser verificada): o sino mostra o aviso, não 0. */
  failed: boolean;
};

/**
 * Leitura mínima do sino (roda em toda carga do layout da equipe): mesmo registro e mesmas
 * consultas das Pendências, sem contagens nem savepoints: um comando `select exists(…), …` com os
 * provedores SQL e os candidatos da Medicina; a função `org*Tx` de um provedor da Medicina só roda
 * quando ele tem candidato (M4). Falha → `failed: true` (o sino mostra "!"), nunca "sem
 * pendências".
 */
export async function getNotificationsBadge(
  ctx: TenantContext,
): Promise<NotificationsBadge> {
  try {
    return await readPending(ctx.tenantId, ctx.userId, async (reader) => {
      const plan = await planPendingFor(ctx, reader);
      const found = await reader.existence(plan.load.map((provider) => provider.key));
      return {
        keys: plan.load.flatMap((p) => {
          const exists = found.get(p.key);
          return exists ? notificationKeysFromExistence(p.key, exists) : [];
        }),
        failed: plan.unverifiable.length > 0,
      };
    });
  } catch (error) {
    logTenantEvent("error", {
      operation: "platform.notifications.badge",
      outcome: "rejected",
      orgId: ctx.tenantId,
      userId: ctx.userId,
      error: safeErrorMessage(error),
    });
    return { keys: [], failed: true };
  }
}
