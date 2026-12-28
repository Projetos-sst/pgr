import "server-only";

import { cache } from "react";

import {
  getCompanyTrailAction,
  getOfficeTrailBadgeAction,
  getOnboardingProgressAction,
  listTrailCompaniesAction,
} from "@/shared/server/actions/platform/onboarding";

/**
 * Progresso da Trilha de Sucesso memoizado por request (`React.cache`): as páginas
 * (`/welcome`, `/getting-started`) chamam este carregador e o request faz uma única
 * leitura — uma transação `withOrg` — em vez de uma por componente. O layout protegido
 * NÃO o chama (revisão da P4, P2-5): o badge usa `loadOfficeTrailBadge`, bem mais leve. Fica fora do módulo `"use server"` da action, que só pode exportar
 * funções `async` declaradas; a action segue sendo a fonte do gate e do mapeamento de
 * erro. Fora de Server Components (testes em jsdom), `cache` é só repasse.
 */
export const loadOnboardingProgress = cache(getOnboardingProgressAction);

/**
 * F8 · P4: lista de empresas e trilha de uma empresa, memoizadas por request com os mesmos
 * argumentos (`React.cache` compara por valor só primitivos: por isso a página por número).
 */
export const loadTrailCompanies = cache((page: number, search?: string) =>
  listTrailCompaniesAction({ page, search }),
);
export const loadCompanyTrail = cache((companyId: string) =>
  getCompanyTrailAction(companyId),
);

/** Badge do header (layout protegido, toda navegação): só "há documento disponível?". */
export const loadOfficeTrailBadge = cache(getOfficeTrailBadgeAction);
