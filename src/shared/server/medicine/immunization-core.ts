import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import * as repo from "@/shared/db/repositories/occupational-immunization";
import {
  immunizationRecordInputSchema,
  immunizationRequirementInputSchema,
  immunizationRequirementUpdateSchema,
  immunizationVoidSchema,
} from "@/shared/domains/medicine/immunization";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const uuid = (message: string) => (id: string) => requiredUuid(message).parse(id);
const companyUuid = uuid("Empresa inválida.");
const employeeUuid = uuid("Funcionário inválido.");
const requirementUuid = uuid("Requisito de imunização inválido.");
const recordUuid = uuid("Registro de imunização inválido.");

/**
 * Imunização ocupacional (NOB-110, F6c2, lacuna 8; NR-7 7.3.2 l): núcleo comum da Server Action e
 * do REST. Nenhuma lista de vacinas nem sugestão de esquema (D8.1, D8.4).
 */
export async function listCompanyImmunizationRequirements(
  ctx: TenantContext,
  companyId: string,
) {
  return repo.listCompanyRequirements(ctx, companyUuid(companyId));
}

export async function getImmunizationRequirement(ctx: TenantContext, id: string) {
  return repo.getRequirement(ctx, requirementUuid(id));
}

export async function createImmunizationRequirement(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  const id = companyUuid(companyId);
  return repo.createRequirement(ctx, id, immunizationRequirementInputSchema.parse(input));
}

export async function updateImmunizationRequirement(
  ctx: TenantContext,
  id: string,
  input: unknown,
) {
  const requirementId = requirementUuid(id);
  return repo.updateRequirement(
    ctx,
    requirementId,
    immunizationRequirementUpdateSchema.parse(input),
  );
}

export async function getEmployeeImmunization(ctx: TenantContext, employeeId: string) {
  return repo.getEmployeeImmunization(ctx, employeeUuid(employeeId), todayInSaoPaulo());
}

export async function recordEmployeeImmunization(
  ctx: TenantContext,
  employeeId: string,
  input: unknown,
) {
  const id = employeeUuid(employeeId);
  return repo.recordImmunization(
    ctx,
    id,
    immunizationRecordInputSchema.parse(input),
    todayInSaoPaulo(),
  );
}

export async function voidImmunizationRecord(
  ctx: TenantContext,
  recordId: string,
  input: unknown,
) {
  const id = recordUuid(recordId);
  return repo.voidImmunizationRecord(
    ctx,
    id,
    immunizationVoidSchema.parse(input),
    todayInSaoPaulo(),
  );
}

export async function getCompanyImmunizationPendencies(
  ctx: TenantContext,
  companyId: string,
) {
  return repo.getCompanyPendencies(ctx, companyUuid(companyId), todayInSaoPaulo());
}
