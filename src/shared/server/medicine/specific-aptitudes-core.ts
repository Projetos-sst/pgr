import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import * as repo from "@/shared/db/repositories/health-exam-specific-aptitudes";
import { specificAptitudesInputSchema } from "@/shared/domains/medicine/specific-aptitudes";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

import { getAsoReadiness } from "./aso-core";

const examUuid = (id: string) => requiredUuid("Exame inválido.").parse(id);

/**
 * Aptidões para atividades específicas do exame (NR-7 7.5.19.2) + as atividades críticas que o
 * plano aprovado exige para o trabalhador (NR-7 7.5.3). Leitura da equipe (o ASO as consigna).
 */
export async function getSpecificAptitudes(ctx: TenantContext, examId: string) {
  const id = examUuid(examId);
  const [aptitudes, readiness] = await Promise.all([
    repo.listSpecificAptitudes(ctx, id),
    getAsoReadiness(ctx, id),
  ]);
  return {
    aptitudes,
    requiredActivities: readiness.requiredSpecificActivities,
  };
}

/** Só o examinador do exame grava (conjunto completo: o que não vier é retirado). */
export function putSpecificAptitudes(ctx: TenantContext, examId: string, input: unknown) {
  return repo.replaceSpecificAptitudes(
    ctx,
    examUuid(examId),
    specificAptitudesInputSchema.parse(input),
  );
}

/** A conta da sessão é o examinador do exame? Só orienta a UI; o servidor e o banco conferem. */
export function canRecordSpecificAptitudes(ctx: TenantContext, examId: string) {
  return repo.canRecordSpecificAptitudes(ctx, examUuid(examId));
}
