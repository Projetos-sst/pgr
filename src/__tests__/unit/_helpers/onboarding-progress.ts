/**
 * Fábrica de progresso da Trilha (recorte Escritório) para os testes de tela: contagens
 * zeradas por padrão, viewer administrador e nenhum grupo de fatos com falha. Fictício.
 */
import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import {
  deriveOnboardingProgress,
  officeTrailViewer,
  type OnboardingCounts,
  type OnboardingFactGroup,
  type OnboardingProgress,
} from "@/shared/domains/platform/onboarding";
import type { DomainRole } from "@/shared/tenant/roles";

export function trailCounts(overrides: Partial<OnboardingCounts> = {}): OnboardingCounts {
  return {
    companies: 0,
    enabledServices: 0,
    pgrEnabledCompanies: 0,
    employees: 0,
    workUnits: 0,
    ges: 0,
    risks: 0,
    pgrs: 0,
    epiCatalogItems: 0,
    serviceOrders: 0,
    publishedPgrs: 0,
    currentSignedPcmsos: 0,
    members: 1,
    teamAvailable: 0,
    ...overrides,
  };
}

/** Todos os essenciais com fato persistido. */
export const ALL_ESSENTIALS: Partial<OnboardingCounts> = {
  companies: 1,
  enabledServices: 1,
  pgrEnabledCompanies: 1,
  workUnits: 1,
  employees: 1,
  ges: 1,
  risks: 1,
  pgrs: 1,
};

export function trailProgress(
  overrides: Partial<OnboardingCounts> = {},
  options: {
    role?: DomainRole;
    areas?: AccessArea[];
    failed?: OnboardingFactGroup[];
  } = {},
): OnboardingProgress {
  const { role = "owner", areas = ["safety", "health"], failed = [] } = options;
  return deriveOnboardingProgress(
    { counts: trailCounts(overrides), failed },
    officeTrailViewer(role, areas),
  );
}
