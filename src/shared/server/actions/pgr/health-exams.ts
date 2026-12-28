"use server";

import { revalidatePath } from "next/cache";

import { NotFoundError } from "@/shared/errors/not-found-error";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { officeAction } from "@/shared/server/office-action";
import type { ActionResult } from "@/shared/server/result";
import {
  healthExamAnnulmentSchema,
  healthExamInputSchema,
  healthExamListFiltersSchema,
  type HealthExamAnnulmentInput,
  type HealthExamInput,
  type HealthExamListItem,
} from "@/shared/domains/pgr/health-exams";
import type { Paginated } from "@/shared/pagination";
import * as repo from "@/shared/db/repositories/health-exams";
import type {
  HealthExamRecord,
  HealthRecordLifecycleEvent,
} from "@/shared/db/schema/health-exams";

const BASE_PATH = "/health-exams";

// Telas que exibem exames além de /health-exams: painel da Medicina e ficha do
// funcionário (ambas force-dynamic; isso só mantém o cache de navegação coerente).
function revalidateExamViews(employeeId: string): void {
  revalidatePath(BASE_PATH);
  revalidatePath("/medicine");
  revalidatePath(`/employees/${employeeId}`);
}

/** `examType` chega cru (ex.: da URL) e é validado aqui: fora do enum → VALIDATION. */
export type ListHealthExamsActionParams = Omit<
  repo.ListHealthExamsParams,
  "examType" | "includeAnnulled"
> & {
  examType?: string;
  includeAnnulled?: boolean | string;
};

export async function listHealthExamsAction(
  params: ListHealthExamsActionParams = {},
): Promise<ActionResult<Paginated<HealthExamListItem>>> {
  return officeAction("pgr.health-exams.list", async ({ tenantId }) => {
    // ID malformado ou tipo fora do enum → ZodError → VALIDATION (nunca lista
    // vazia). Os filtros são somados a org_id no repositório: ID de outro tenant →
    // lista vazia.
    const filters = healthExamListFiltersSchema.parse({
      employeeId: params.employeeId,
      companyId: params.companyId,
      examType: params.examType,
      includeAnnulled:
        typeof params.includeAnnulled === "boolean"
          ? String(params.includeAnnulled)
          : params.includeAnnulled,
    });
    return repo.listHealthExams(tenantId, {
      ...params,
      ...filters,
      examType: filters.examType,
      includeAnnulled: filters.includeAnnulled ?? false,
    });
  });
}

export async function getHealthExamAction(
  id: string,
): Promise<ActionResult<repo.HealthExamDetail>> {
  return officeAction("pgr.health-exams.get", async ({ tenantId }) => {
    const exam = await repo.getHealthExamById(tenantId, id);
    if (!exam) throw new NotFoundError();
    return exam;
  });
}

export async function createHealthExamAction(
  input: HealthExamInput,
): Promise<ActionResult<HealthExamRecord>> {
  return officeAction(
    "pgr.health-exams.create",
    async ({ tenantId }) => {
      const data = healthExamInputSchema.parse(input);
      const exam = await repo.createHealthExam(tenantId, data);
      revalidateExamViews(data.employeeId);
      return exam;
    },
    { audit: true },
  );
}

export async function updateHealthExamAction(
  id: string,
  input: HealthExamInput,
): Promise<ActionResult<HealthExamRecord>> {
  return officeAction(
    "pgr.health-exams.update",
    async ({ tenantId }) => {
      const data = healthExamInputSchema.parse(input);
      const exam = await repo.updateHealthExam(tenantId, id, data);
      if (!exam) throw new NotFoundError();
      revalidateExamViews(data.employeeId);
      revalidatePath(`${BASE_PATH}/${id}/edit`);
      return exam;
    },
    { audit: true },
  );
}

const examUuid = (id: string) => requiredUuid("Exame inválido.").parse(id);

function revalidateLifecycleViews(examId: string): void {
  revalidatePath(BASE_PATH);
  revalidatePath("/medicine");
  revalidatePath(`${BASE_PATH}/${examId}/edit`);
}

/**
 * Anula o registro do exame (NOB-110, F2a): no lugar da exclusão. O exame continua no prontuário
 * (NR-7 7.6.1), legível para quem já tinha acesso, e sai dos fluxos ativos. Equipe do escritório.
 */
export async function annulHealthExamAction(
  id: string,
  input: HealthExamAnnulmentInput,
): Promise<ActionResult<HealthRecordLifecycleEvent>> {
  return officeAction(
    "pgr.health-exams.annul",
    async (ctx) => {
      const { reason } = healthExamAnnulmentSchema.parse(input);
      const event = await repo.annulHealthExam(ctx, examUuid(id), reason);
      revalidateLifecycleViews(id);
      return event;
    },
    { audit: true },
  );
}

/** Reativa o registro anulado (D2.5: só o administrador do escritório), com motivo. */
export async function reinstateHealthExamAction(
  id: string,
  input: HealthExamAnnulmentInput,
): Promise<ActionResult<HealthRecordLifecycleEvent>> {
  return officeAction(
    "pgr.health-exams.reinstate",
    async (ctx) => {
      const { reason } = healthExamAnnulmentSchema.parse(input);
      const event = await repo.reinstateHealthExam(ctx, examUuid(id), reason);
      revalidateLifecycleViews(id);
      return event;
    },
    { audit: true },
  );
}

/** Histórico de anulação e reativação do exame. */
export async function listHealthExamLifecycleAction(
  id: string,
): Promise<ActionResult<HealthRecordLifecycleEvent[]>> {
  return officeAction("pgr.health-exams.lifecycle", async ({ tenantId }) => {
    const events = await repo.listHealthExamLifecycleEvents(tenantId, examUuid(id));
    if (!events) throw new NotFoundError();
    return events;
  });
}
