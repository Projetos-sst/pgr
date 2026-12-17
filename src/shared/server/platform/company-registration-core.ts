import "server-only";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { createCompany } from "@/shared/db/repositories/companies";
import { companyCreateSchema } from "@/shared/domains/pgr/companies";

/**
 * Cadastro da empresa com os serviços escolhidos (reextração da #137, SEG-05). Action e REST
 * passam por aqui. Regra da 0078: só o owner habilita serviço. Colaborador que envia
 * `initialModules` recebe FORBIDDEN e nada é criado, o mesmo padrão de `changeCompanyModule`
 * (recusa explícita, nunca ignorar em silêncio); sem seleção, cadastra como antes. Empresa,
 * serviços e histórico (`company_module_events`, com ator e motivo) gravam na mesma transação.
 */
export async function registerCompany(ctx: TenantContext, raw: unknown) {
  const { initialModules, moduleReason, ...company } = companyCreateSchema.parse(raw);
  if (initialModules.length && ctx.role !== "owner")
    throw new ForbiddenError(
      "Somente o administrador pode habilitar os serviços da empresa.",
    );
  return createCompany(
    ctx.tenantId,
    company,
    initialModules.length
      ? { actor: ctx.userId, modules: initialModules, reason: moduleReason }
      : undefined,
  );
}
