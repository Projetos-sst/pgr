import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as dashboardRepo from "@/shared/db/repositories/dashboard";
import type { DashboardSummary } from "@/shared/domains/platform/dashboard";

import { planPendingFor } from "./pending-items-core";

/**
 * Dashboard da sessão (§17) — núcleo comum da Server Action, da REST `GET /dashboard/summary` e do
 * relatório "Resumo da organização". O plano das pendências é o MESMO da tela Pendências
 * (`planPendingFor`: papel e áreas da sessão), então os números coincidem para o mesmo ator.
 */
export async function getDashboardSummary(ctx: TenantContext): Promise<DashboardSummary> {
  return dashboardRepo.getDashboardSummary(ctx.tenantId, {
    userId: ctx.userId,
    planPending: (reader) => planPendingFor(ctx, reader),
  });
}
