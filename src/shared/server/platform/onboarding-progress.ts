import "server-only";

import { cache } from "react";

import { getOnboardingProgressAction } from "@/shared/server/actions/platform/onboarding";

/**
 * Progresso da Trilha de Sucesso memoizado por request (`React.cache`): o layout
 * protegido (badge) e a página (`/welcome`, `/getting-started`) chamam este carregador
 * e o request faz uma única leitura — uma transação `withOrg` — em vez de uma por
 * componente. Fica fora do módulo `"use server"` da action, que só pode exportar
 * funções `async` declaradas; a action segue sendo a fonte do gate e do mapeamento de
 * erro. Fora de Server Components (testes em jsdom), `cache` é só repasse.
 */
export const loadOnboardingProgress = cache(getOnboardingProgressAction);
