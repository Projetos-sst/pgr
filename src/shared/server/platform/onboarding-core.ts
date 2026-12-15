import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as dashboardRepo from "@/shared/db/repositories/dashboard";
import { ACCESS_AREAS, allowedAreas } from "@/shared/domains/platform/access-scopes";
import {
  deriveOnboardingProgress,
  officeTrailViewer,
  type OnboardingProgress,
} from "@/shared/domains/platform/onboarding";
import { toDomainRole } from "@/shared/tenant/roles";

/**
 * Progresso da Trilha (recorte Escritório) para a sessão — núcleo comum da Server Action
 * e da REST `GET /api/v1/onboarding`, para que as duas nunca divirjam. O tenant e o papel
 * vêm da sessão; o administrador nunca é restrito por escopo, então só o colaborador lê
 * as próprias áreas. Se essa leitura falhar, as etapas com área ficam `error` (nunca
 * "fora do acesso" nem "pendente").
 */
export async function getOnboardingProgress(
  ctx: TenantContext,
): Promise<OnboardingProgress> {
  const role = toDomainRole(ctx.role);
  const isOwner = role === "owner";
  const { scopeAreas, ...facts } = await dashboardRepo.getOnboardingFacts(
    ctx.tenantId,
    isOwner ? undefined : ctx.userId,
  );
  const areas = isOwner
    ? [...ACCESS_AREAS]
    : allowedAreas(
        role,
        (scopeAreas ?? []).map((area) => ({ area })),
      );
  return deriveOnboardingProgress(facts, officeTrailViewer(role, areas));
}
