"use server";

import { revalidatePath } from "next/cache";

import * as repo from "@/shared/db/repositories/clinics";
import type { Clinic } from "@/shared/db/schema/clinics";
import {
  clinicInputSchema,
  type ClinicInput,
  type ClinicOption,
} from "@/shared/domains/medicine/clinics";
import { NotFoundError } from "@/shared/errors/not-found-error";
import type { Paginated } from "@/shared/pagination";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";

const BASE_PATH = "/clinics";

export async function listClinicsAction(
  params: repo.ListClinicsParams = {},
): Promise<ActionResult<Paginated<Clinic>>> {
  return officeAction("medicine.clinics.list", ({ tenantId }) =>
    repo.listClinics(tenantId, params),
  );
}

export async function listClinicOptionsAction(): Promise<ActionResult<ClinicOption[]>> {
  return officeAction("medicine.clinics.options", ({ tenantId }) =>
    repo.listClinicOptions(tenantId),
  );
}

export async function getClinicAction(id: string): Promise<ActionResult<Clinic>> {
  return officeAction("medicine.clinics.get", async ({ tenantId }) => {
    const clinic = await repo.getClinicById(tenantId, id);
    if (!clinic) throw new NotFoundError();
    return clinic;
  });
}

export async function getClinicDependentsAction(
  id: string,
): Promise<ActionResult<repo.ClinicDependents>> {
  return officeAction("medicine.clinics.dependents", async ({ tenantId }) => {
    const dependents = await repo.countClinicDependents(tenantId, id);
    if (!dependents) throw new NotFoundError();
    return dependents;
  });
}

export async function createClinicAction(
  input: ClinicInput,
): Promise<ActionResult<Clinic>> {
  return officeAction(
    "medicine.clinics.create",
    async ({ tenantId }) => {
      const clinic = await repo.createClinic(tenantId, clinicInputSchema.parse(input));
      revalidatePath(BASE_PATH);
      return clinic;
    },
    { audit: true },
  );
}

export async function updateClinicAction(
  id: string,
  input: ClinicInput,
): Promise<ActionResult<Clinic>> {
  return officeAction(
    "medicine.clinics.update",
    async ({ tenantId }) => {
      const clinic = await repo.updateClinic(
        tenantId,
        id,
        clinicInputSchema.parse(input),
      );
      if (!clinic) throw new NotFoundError();
      revalidatePath(BASE_PATH);
      revalidatePath(`${BASE_PATH}/${id}/edit`);
      return clinic;
    },
    { audit: true },
  );
}

export async function deleteClinicAction(
  id: string,
): Promise<ActionResult<{ id: string }>> {
  return officeAction(
    "medicine.clinics.delete",
    async ({ tenantId }) => {
      const deleted = await repo.deleteClinic(tenantId, id);
      if (!deleted) throw new NotFoundError();
      revalidatePath(BASE_PATH);
      return { id };
    },
    { audit: true },
  );
}
