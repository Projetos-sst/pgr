"use server";

import { revalidatePath } from "next/cache";

import * as repo from "@/shared/db/repositories/accidents";
import {
  accidentCreateSchema,
  accidentFiltersSchema,
  accidentStatusTransitionSchema,
  accidentUpdateSchema,
  type AccidentCreateInput,
  type AccidentFilters,
  type AccidentListItem,
  type AccidentStatusTransitionInput,
  type AccidentUpdateInput,
} from "@/shared/domains/safety/accident";
import type { Accident } from "@/shared/db/schema";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import type { Paginated } from "@/shared/pagination";
import {
  incidentOptionsQuerySchema,
  type IncidentOptionsInput,
  type SelectOptionsPage,
} from "@/shared/domains/platform/select-options";

const BASE = "/incidents";

/**
 * Seletor de incidente com busca (§18, padrão F8 · P11): origem do plano de ação e da auditoria
 * de risco. Só leitura, pelo gate de escritório (`client` → `FORBIDDEN`); tenant e escopo do
 * colaborador como na listagem; no máximo 20 opções + `hasMore`, rótulo sem dado de saúde.
 */
export async function searchIncidentOptionsAction(
  input: IncidentOptionsInput = {},
): Promise<ActionResult<SelectOptionsPage>> {
  return officeAction("safety.accidents.search_options", ({ tenantId }) =>
    repo.searchIncidentOptions(tenantId, incidentOptionsQuerySchema.parse(input)),
  );
}

export async function listAccidentsAction(
  input: AccidentFilters = {},
): Promise<ActionResult<Paginated<AccidentListItem>>> {
  return officeAction("safety.accidents.list", ({ tenantId }) =>
    repo.listAccidents(tenantId, accidentFiltersSchema.parse(input)),
  );
}

export type ManagementIncidentItem = AccidentListItem & { activePlanCount: number };

/**
 * Lista para a tela de **gestão do ciclo de vida**: incidentes + contagem de planos ativos
 * por incidente (para exibir pendências e antecipar o bloqueio de conclusão). A contagem é
 * enriquecida no servidor via `countActivePlansForIncident` (sem Drizzle na Action).
 */
export async function listIncidentsManagementAction(
  input: AccidentFilters = {},
): Promise<ActionResult<Paginated<ManagementIncidentItem>>> {
  return officeAction("safety.accidents.management_list", async ({ tenantId }) => {
    const { rows, total } = await repo.listAccidents(
      tenantId,
      accidentFiltersSchema.parse(input),
    );
    const enriched = await Promise.all(
      rows.map(async (row) => ({
        ...row,
        activePlanCount: await repo.countActivePlansForIncident(tenantId, row.id),
      })),
    );
    return { rows: enriched, total };
  });
}

export async function getAccidentAction(id: string): Promise<ActionResult<Accident>> {
  return officeAction("safety.accidents.get", async ({ tenantId }) => {
    const row = await repo.getAccidentById(tenantId, id);
    if (!row) throw new NotFoundError();
    return row;
  });
}

export async function createAccidentAction(
  input: AccidentCreateInput,
): Promise<ActionResult<Accident>> {
  return officeAction(
    "safety.accidents.create",
    async ({ tenantId }) => {
      const row = await repo.createAccident(tenantId, accidentCreateSchema.parse(input));
      revalidatePath(BASE);
      return row;
    },
    { audit: true },
  );
}

export async function updateAccidentAction(
  id: string,
  input: AccidentUpdateInput,
): Promise<ActionResult<Accident>> {
  return officeAction(
    "safety.accidents.update",
    async ({ tenantId }) => {
      const row = await repo.updateAccident(
        tenantId,
        id,
        accidentUpdateSchema.parse(input),
      );
      if (!row) throw new NotFoundError();
      revalidatePath(BASE);
      revalidatePath(`${BASE}/${id}`);
      return row;
    },
    { audit: true },
  );
}

export async function deleteAccidentAction(
  id: string,
): Promise<ActionResult<{ deleted: true }>> {
  return officeAction(
    "safety.accidents.delete",
    async ({ tenantId }) => {
      const ok = await repo.deleteAccident(tenantId, id);
      if (!ok) throw new NotFoundError();
      revalidatePath(BASE);
      return { deleted: true as const };
    },
    { audit: true },
  );
}

export async function setAccidentStatusAction(
  id: string,
  input: AccidentStatusTransitionInput,
): Promise<ActionResult<Accident>> {
  return officeAction(
    "safety.accidents.set_status",
    async ({ tenantId }) => {
      const { status, justification } = accidentStatusTransitionSchema.parse(input);
      const row = await repo.setAccidentStatus(tenantId, id, status, justification);
      if (!row) throw new NotFoundError();
      revalidatePath(BASE);
      revalidatePath(`${BASE}/${id}`);
      return row;
    },
    { audit: true },
  );
}
