import { NoTenantContextError, UnauthorizedError } from "@/shared/auth/errors";
import { requireTenantContext } from "@/shared/auth/require-tenant-context";

import { ForbiddenView } from "./_components/forbidden-view";

/**
 * 403 (`forbidden()` do Next 16). A API é experimental e depende de
 * `experimental.authInterrupts`, que já estava ligada no `next.config.ts` antes da F8 —
 * `requireOfficeStaffPage` a usa desde a fatia 007. Este arquivo não liga flag nenhuma.
 *
 * O destino depende do papel da sessão (F8 · P8, G-02). Sem sessão ou sem organização,
 * cai no texto neutro, que leva a `/welcome`; falha não mapeada sobe (não silenciar).
 */
async function sessionRole(): Promise<string | null> {
  try {
    return (await requireTenantContext()).role;
  } catch (error) {
    if (error instanceof NoTenantContextError || error instanceof UnauthorizedError) {
      return null;
    }
    throw error;
  }
}

export default async function Forbidden() {
  const role = await sessionRole();
  return <ForbiddenView role={role} />;
}
