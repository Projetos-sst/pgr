"use server";

import type { OnboardingProgress } from "@/shared/domains/platform/onboarding";
import type { Paginated } from "@/shared/pagination";
import { officeAction } from "@/shared/server/office-action";
import {
  getCompanyTrail,
  getOfficeTrailBadge,
  getOnboardingProgress,
  listTrailCompanies,
  type CompanyTrail,
  type OfficeTrailBadge,
  type TrailCompanySummary,
} from "@/shared/server/platform/onboarding-core";
import type { ActionResult } from "@/shared/server/result";

export async function getOnboardingProgressAction(): Promise<
  ActionResult<OnboardingProgress>
> {
  return officeAction("platform.onboarding.progress", getOnboardingProgress);
}

/**
 * F8 · P4 (revisão P2-5): badge do header — só "há documento disponível?", em toda navegação.
 * O progresso inteiro da Trilha fica para a página.
 */
export async function getOfficeTrailBadgeAction(): Promise<
  ActionResult<OfficeTrailBadge>
> {
  return officeAction("platform.onboarding.badge", getOfficeTrailBadge);
}

/** F8 · P4: empresas visíveis com o resumo da trilha de cada serviço (paginado). */
export async function listTrailCompaniesAction(
  params: { page?: number; pageSize?: number; search?: string } = {},
): Promise<ActionResult<Paginated<TrailCompanySummary>>> {
  return officeAction("platform.onboarding.companies", (ctx) =>
    listTrailCompanies(ctx, {
      page: params.page,
      pageSize: params.pageSize,
      search: typeof params.search === "string" ? params.search : undefined,
    }),
  );
}

/** F8 · P4: trilha completa de uma empresa (outro tenant ou fora do escopo → NOT_FOUND). */
export async function getCompanyTrailAction(
  companyId: string,
): Promise<ActionResult<CompanyTrail>> {
  return officeAction("platform.onboarding.company", (ctx) =>
    getCompanyTrail(ctx, companyId),
  );
}
