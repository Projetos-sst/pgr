"use server";

import { revalidatePath } from "next/cache";

import { NotFoundError } from "@/shared/errors/not-found-error";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import {
  gesInputSchema,
  gesJobRoleInputSchema,
  gesJobRoleUpdateSchema,
  type GesInput,
  type GesJobRoleInput,
  type GesJobRoleItem,
  type GesJobRoleUpdateInput,
  type JobRoleOption,
} from "@/shared/domains/pgr/ges";
import {
  gesExposedWorkersInputSchema,
  type GesExposedWorkersDto,
  type GesExposedWorkersInput,
} from "@/shared/domains/pgr/exposed-workers";
import * as gesRepo from "@/shared/db/repositories/ges";
import { createGesVersion } from "@/shared/db/repositories/ges-copy";
import {
  gesOptionsQuerySchema,
  type GesOptionsInput,
  type SelectOptionsPage,
} from "@/shared/domains/platform/select-options";
import * as linkRepo from "@/shared/db/repositories/ges-job-roles";
import * as gesRisksRepo from "@/shared/db/repositories/ges-risks";
import type { GesRiskItem } from "@/shared/domains/pgr/ges-risks";
import type { PageParams, Paginated } from "@/shared/pagination";
import type { Ges } from "@/shared/db/schema/ges";

const BASE_PATH = "/ges";

function revalidateGesLinks(gesId: string): void {
  revalidatePath(`${BASE_PATH}/${gesId}/edit`);
  revalidatePath(BASE_PATH);
}

export async function listGesRisksAction(
  gesId: string,
  params: PageParams = {},
): Promise<ActionResult<Paginated<GesRiskItem>>> {
  return officeAction("pgr.ges.risks", ({ tenantId }) =>
    gesRisksRepo.listGesRisks(tenantId, gesId, params),
  );
}

export async function listGesAction(
  params: gesRepo.ListGesParams = {},
): Promise<ActionResult<gesRepo.GesListResult>> {
  return officeAction("pgr.ges.list", ({ tenantId }) =>
    gesRepo.listGes(tenantId, params),
  );
}

/** Opções (id + nome) de GES — usado no select de GES-inline da função (#194). */
export async function listGesOptionsAction(): Promise<ActionResult<gesRepo.GesOption[]>> {
  return officeAction("pgr.ges.options", ({ tenantId }) =>
    gesRepo.listGesOptions(tenantId),
  );
}

/**
 * Seletor com busca (F8 · P11): GES pelo nome, opcionalmente só da empresa/unidade. Só leitura, pelo gate de escritório; tenant e
 * escopo do colaborador como na listagem; no máximo 20 opções + `hasMore`.
 */
export async function searchGesOptionsAction(
  input: GesOptionsInput = {},
): Promise<ActionResult<SelectOptionsPage>> {
  return officeAction("pgr.ges.search_options", ({ tenantId }) =>
    gesRepo.searchGesOptions(tenantId, gesOptionsQuerySchema.parse(input)),
  );
}

export async function getGesAction(
  id: string,
): Promise<
  ActionResult<{ ges: Ges; exposedWorkers: number; exposed: GesExposedWorkersDto }>
> {
  return officeAction("pgr.ges.get", async ({ tenantId }) => {
    const found = await gesRepo.getGesById(tenantId, id);
    if (!found) throw new NotFoundError();
    const exposed = await gesRepo.getGesExposedWorkers(tenantId, id);
    return { ges: found, exposedWorkers: exposed.effective, exposed };
  });
}

export async function setGesExposedWorkersAction(
  id: string,
  input: GesExposedWorkersInput,
): Promise<ActionResult<GesExposedWorkersDto>> {
  return officeAction(
    "pgr.ges.exposed_workers.set",
    async ({ tenantId, userId }) => {
      const data = gesExposedWorkersInputSchema.parse(input);
      const dto = await gesRepo.setGesExposedWorkers(tenantId, id, data, userId);
      revalidatePath(BASE_PATH);
      revalidatePath(`${BASE_PATH}/${id}/edit`);
      return dto;
    },
    { audit: true },
  );
}

export async function clearGesExposedWorkersAction(
  id: string,
): Promise<ActionResult<GesExposedWorkersDto>> {
  return officeAction(
    "pgr.ges.exposed_workers.clear",
    async ({ tenantId }) => {
      const dto = await gesRepo.clearGesExposedWorkers(tenantId, id);
      revalidatePath(BASE_PATH);
      revalidatePath(`${BASE_PATH}/${id}/edit`);
      return dto;
    },
    { audit: true },
  );
}

export async function createGesAction(input: GesInput): Promise<ActionResult<Ges>> {
  return officeAction(
    "pgr.ges.create",
    async ({ tenantId }) => {
      const data = gesInputSchema.parse(input);
      const row = await gesRepo.createGes(tenantId, data);
      revalidatePath(BASE_PATH);
      return row;
    },
    { audit: true },
  );
}

export async function updateGesAction(
  id: string,
  input: GesInput,
): Promise<ActionResult<Ges>> {
  return officeAction(
    "pgr.ges.update",
    async ({ tenantId }) => {
      const data = gesInputSchema.parse(input);
      const row = await gesRepo.updateGes(tenantId, id, data);
      if (!row) throw new NotFoundError();
      revalidatePath(BASE_PATH);
      revalidatePath(`${BASE_PATH}/${id}/edit`);
      return row;
    },
    { audit: true },
  );
}

export async function deleteGesAction(id: string): Promise<ActionResult<{ id: string }>> {
  return officeAction(
    "pgr.ges.delete",
    async ({ tenantId }) => {
      const deleted = await gesRepo.deleteGes(tenantId, id);
      if (!deleted) throw new NotFoundError();
      revalidatePath(BASE_PATH);
      return { id };
    },
    { audit: true },
  );
}

export async function createGesVersionAction(
  id: string,
): Promise<ActionResult<{ id: string; replacedInPgrs: number }>> {
  return officeAction(
    "pgr.ges.version",
    async ({ tenantId }) => {
      const result = await createGesVersion(tenantId, id);
      revalidatePath(BASE_PATH);
      revalidatePath("/pgr");
      return result;
    },
    { audit: true },
  );
}

export async function getGesDependentsAction(
  id: string,
): Promise<ActionResult<Awaited<ReturnType<typeof gesRepo.countGesDependents>>>> {
  return officeAction("pgr.ges.dependents", ({ tenantId }) =>
    gesRepo.countGesDependents(tenantId, id),
  );
}

export async function listGesJobRolesAction(
  gesId: string,
): Promise<ActionResult<GesJobRoleItem[]>> {
  return officeAction("pgr.ges_job_roles.list", ({ tenantId }) =>
    linkRepo.listGesJobRoles(tenantId, { gesId }),
  );
}

export async function listAvailableJobRolesAction(
  gesId: string,
): Promise<ActionResult<JobRoleOption[]>> {
  return officeAction("pgr.ges_job_roles.available", ({ tenantId }) =>
    linkRepo.listAvailableJobRolesForGes(tenantId, gesId),
  );
}

export async function addGesJobRoleAction(
  input: GesJobRoleInput,
): Promise<ActionResult<{ gesId: string }>> {
  return officeAction(
    "pgr.ges_job_roles.add",
    async ({ tenantId }) => {
      const data = gesJobRoleInputSchema.parse(input);
      await linkRepo.createGesJobRole(tenantId, data);
      revalidateGesLinks(data.gesId);
      return { gesId: data.gesId };
    },
    { audit: true },
  );
}

export async function updateGesJobRoleAction(
  id: string,
  gesId: string,
  input: GesJobRoleUpdateInput,
): Promise<ActionResult<{ id: string }>> {
  return officeAction(
    "pgr.ges_job_roles.update",
    async ({ tenantId }) => {
      const data = gesJobRoleUpdateSchema.parse(input);
      const row = await linkRepo.updateGesJobRole(tenantId, id, data);
      if (!row) throw new NotFoundError();
      revalidateGesLinks(gesId);
      return { id };
    },
    { audit: true },
  );
}

export async function removeGesJobRoleAction(
  id: string,
  gesId: string,
): Promise<ActionResult<{ id: string }>> {
  return officeAction(
    "pgr.ges_job_roles.remove",
    async ({ tenantId }) => {
      const deleted = await linkRepo.deleteGesJobRole(tenantId, id);
      if (!deleted) throw new NotFoundError();
      revalidateGesLinks(gesId);
      return { id };
    },
    { audit: true },
  );
}
