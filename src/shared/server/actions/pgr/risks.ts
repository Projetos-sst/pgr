"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { NotFoundError } from "@/shared/errors/not-found-error";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import type { Paginated } from "@/shared/pagination";
import {
  riskInputSchema,
  type RiskInput,
  type RiskListItem,
} from "@/shared/domains/pgr/risk";
import * as repo from "@/shared/db/repositories/risks";
import {
  riskOptionsQuerySchema,
  type RiskOptionsInput,
  type SelectOptionsPage,
} from "@/shared/domains/platform/select-options";
import type { Risk } from "@/shared/db/schema/risks";

const BASE_PATH = "/risks";

export async function listRisksAction(
  params: repo.ListRisksParams = {},
): Promise<ActionResult<Paginated<RiskListItem>>> {
  return officeAction("pgr.risks.list", ({ tenantId }) =>
    repo.listRisks(tenantId, params),
  );
}

/**
 * Seletor com busca (F8 · P11): riscos pela descrição, opcionalmente só da empresa/unidade/GES. Só leitura, pelo gate de escritório; tenant e
 * escopo do colaborador como na listagem; no máximo 20 opções + `hasMore`.
 */
export async function searchRiskOptionsAction(
  input: RiskOptionsInput = {},
): Promise<ActionResult<SelectOptionsPage>> {
  return officeAction("pgr.risks.search_options", ({ tenantId }) =>
    repo.searchRiskOptions(tenantId, riskOptionsQuerySchema.parse(input)),
  );
}

export async function getRiskAction(id: string): Promise<ActionResult<Risk>> {
  return officeAction("pgr.risks.get", async ({ tenantId }) => {
    const row = await repo.getRiskById(tenantId, id);
    if (!row) throw new NotFoundError();
    return row;
  });
}

export async function getRiskDependentsAction(
  id: string,
  excludePgrId?: string,
): Promise<ActionResult<repo.RiskDependents>> {
  return officeAction("pgr.risks.dependents", ({ tenantId }) =>
    repo.getRiskDependents(tenantId, id, z.guid().optional().parse(excludePgrId)),
  );
}

export async function createRiskAction(input: RiskInput): Promise<ActionResult<Risk>> {
  return officeAction(
    "pgr.risks.create",
    async ({ tenantId }) => {
      const values = riskInputSchema.parse(input);
      const row = await repo.createRisk(tenantId, values);
      revalidatePath(BASE_PATH);
      return row;
    },
    { audit: true },
  );
}

export async function updateRiskAction(
  id: string,
  input: RiskInput,
): Promise<ActionResult<Risk>> {
  return officeAction(
    "pgr.risks.update",
    async ({ tenantId }) => {
      const values = riskInputSchema.parse(input);
      const row = await repo.updateRisk(tenantId, id, values);
      if (!row) throw new NotFoundError();
      revalidatePath(BASE_PATH);
      revalidatePath(`${BASE_PATH}/${id}`);
      revalidatePath(`${BASE_PATH}/${id}/edit`);
      return row;
    },
    { audit: true },
  );
}

export async function deleteRiskAction(
  id: string,
): Promise<ActionResult<{ id: string; cancelledPlans: number }>> {
  return officeAction(
    "pgr.risks.delete",
    async ({ tenantId }) => {
      const deleted = await repo.deleteRisk(tenantId, id);
      if (!deleted) throw new NotFoundError();
      revalidatePath(BASE_PATH);
      return { id, cancelledPlans: deleted.cancelledPlans };
    },
    { audit: true },
  );
}
