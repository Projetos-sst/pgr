"use server";
import { revalidatePath } from "next/cache";

import {
  createImmunizationRequirement,
  getCompanyImmunizationPendencies,
  getEmployeeImmunization,
  getImmunizationRequirement,
  listCompanyImmunizationRequirements,
  recordEmployeeImmunization,
  updateImmunizationRequirement,
  voidImmunizationRecord,
} from "@/shared/server/medicine/immunization-core";
import { officeAction } from "@/shared/server/office-action";

/**
 * Imunização ocupacional (NOB-110, F6c2, lacuna 8). Mesmo núcleo do REST. A auditoria grava só
 * operação, escritório e conta: nenhum dado de vacina, data ou categoria.
 */
export async function listImmunizationRequirementsAction(companyId: string) {
  return officeAction("medicine.immunization.requirements.list", (ctx) =>
    listCompanyImmunizationRequirements(ctx, companyId),
  );
}

export async function getImmunizationRequirementAction(id: string) {
  return officeAction("medicine.immunization.requirements.get", (ctx) =>
    getImmunizationRequirement(ctx, id),
  );
}

export async function createImmunizationRequirementAction(
  companyId: string,
  input: unknown,
) {
  return officeAction(
    "medicine.immunization.requirements.create",
    async (ctx) => {
      const view = await createImmunizationRequirement(ctx, companyId, input);
      revalidatePath(`/companies/${view.companyId}/immunization`);
      return view;
    },
    { audit: true },
  );
}

export async function updateImmunizationRequirementAction(id: string, input: unknown) {
  return officeAction(
    "medicine.immunization.requirements.update",
    async (ctx) => {
      const view = await updateImmunizationRequirement(ctx, id, input);
      revalidatePath(`/companies/${view.companyId}/immunization`);
      revalidatePath("/pending-items");
      return view;
    },
    { audit: true },
  );
}

export async function getEmployeeImmunizationAction(employeeId: string) {
  return officeAction("medicine.immunization.records.list", (ctx) =>
    getEmployeeImmunization(ctx, employeeId),
  );
}

export async function recordImmunizationAction(employeeId: string, input: unknown) {
  return officeAction(
    "medicine.immunization.records.create",
    async (ctx) => {
      const view = await recordEmployeeImmunization(ctx, employeeId, input);
      revalidatePath(`/employees/${view.employeeId}`);
      revalidatePath("/pending-items");
      return view;
    },
    { audit: true },
  );
}

export async function voidImmunizationRecordAction(recordId: string, input: unknown) {
  return officeAction(
    "medicine.immunization.records.void",
    async (ctx) => {
      const view = await voidImmunizationRecord(ctx, recordId, input);
      revalidatePath(`/employees/${view.employeeId}`);
      revalidatePath("/pending-items");
      return view;
    },
    { audit: true },
  );
}

export async function immunizationPendenciesAction(companyId: string) {
  return officeAction("medicine.immunization.pendencies", (ctx) =>
    getCompanyImmunizationPendencies(ctx, companyId),
  );
}
