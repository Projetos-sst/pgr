import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getHealthRecordGuardFacts } from "@/shared/db/repositories/health-record-retention";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { healthRecordGuard } from "@/shared/domains/retention/health-record-guard";

const employeeUuid = (id: string) => requiredUuid("Funcionário inválido.").parse(id);

/**
 * Guarda mínima do prontuário do trabalhador (NOB-110, F2a). Padrões conservadores pendentes de
 * decisão (D2.3): cancerígeno sempre "desconhecido" nesta fase (não há catálogo de agentes) e
 * radiação ionizante "sim" com aptidão específica registrada, senão "desconhecido"; desconhecido
 * conta como exposto.
 */
export async function getEmployeeHealthRecordGuard(
  ctx: TenantContext,
  employeeId: string,
) {
  const facts = await getHealthRecordGuardFacts(ctx.tenantId, employeeUuid(employeeId));
  return {
    lastRecordOn: facts.lastRecordOn,
    ...healthRecordGuard({
      employeeStatus: facts.employeeStatus,
      dismissalDate: facts.dismissalDate,
      lastRecordOn: facts.lastRecordOn,
      birthDate: facts.birthDate,
      annexV: {
        carcinogen: "unknown",
        ionizingRadiation: facts.ionizingRadiationAptitude ? "yes" : "unknown",
      },
    }),
  };
}
