import "server-only";

import { NotFoundError } from "@/shared/errors/not-found-error";
import { SERVICE_ORDER_TARGET_TYPE } from "@/shared/domains/safety/service-order-signature";
import { getServiceOrderSignatureSource } from "@/shared/db/repositories/service-order-signature";

/**
 * Barreira das superfícies GENÉRICAS de assinatura (`/signatures`: criar, consultar status,
 * assinar manualmente), que recebem o alvo ou o id da solicitação do cliente. A solicitação só tem
 * a policy de tenant; o escopo do ator mora no alvo. Para OS (NOB-110, 0123), a sessão precisa
 * enxergar a OS sob a RLS dela (empresa/obra) — senão `NotFoundError`, igual a OS inexistente.
 * Outros alvos seguem como antes (`demo` não tem dono; PGR/inspeção têm superfícies próprias).
 */
export async function assertSignatureTargetVisible(
  tenantId: string,
  targetType: string,
  targetId: string | null | undefined,
): Promise<void> {
  if (targetType !== SERVICE_ORDER_TARGET_TYPE) return;
  if (!targetId || !(await getServiceOrderSignatureSource(tenantId, targetId))) {
    throw new NotFoundError();
  }
}
