import "server-only";

import { NotFoundError } from "@/shared/errors/not-found-error";
import {
  isScopedSignatureTarget,
  isSignatureTargetVisible,
} from "@/shared/db/repositories/signature-targets";

/**
 * Barreira das superfícies GENÉRICAS de assinatura (`/signatures`: criar, consultar status,
 * assinar manualmente), que recebem o alvo ou o id da solicitação do cliente. A solicitação só tem
 * a policy de tenant; o escopo do ator mora no alvo. Para PGR, inspeção e OS (NOB-110, 0123), a
 * sessão precisa enxergar a linha do alvo sob a RLS dela (empresa/obra/módulo) — senão
 * `NotFoundError`, igual a alvo inexistente. `demo` não tem dono nem escopo: segue como antes.
 */
export async function assertSignatureTargetVisible(
  tenantId: string,
  targetType: string,
  targetId: string | null | undefined,
): Promise<void> {
  if (!isScopedSignatureTarget(targetType)) return;
  if (!targetId || !(await isSignatureTargetVisible(tenantId, targetType, targetId))) {
    throw new NotFoundError();
  }
}
