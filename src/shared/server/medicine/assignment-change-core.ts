import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import * as repo from "@/shared/db/repositories/employee-assignment-changes";
import {
  assignmentPreviewSchema,
  previewMessage,
  riskChangeAssessmentSchema,
} from "@/shared/domains/medicine/risk-change";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const employeeUuid = (id: string) => requiredUuid("Funcionário inválido.").parse(id);
const changeUuid = (id: string) => requiredUuid("Mudança de lotação inválida.").parse(id);

/**
 * Mudança de riscos (NOB-110, F6a, lacuna 5; NR-7 7.5.10): núcleo comum da Server Action e do REST.
 * Mesmo Zod e mesmo repositório nas duas superfícies.
 */

/** Histórico de lotação do funcionário com a situação do exame de mudança de riscos. */
export async function listAssignmentChanges(ctx: TenantContext, employeeId: string) {
  return repo.listEmployeeAssignmentChanges(
    ctx,
    employeeUuid(employeeId),
    todayInSaoPaulo(),
  );
}

/**
 * Simulação (só leitura) da troca de GES/função na mesma empresa: diz se os riscos mudam e se o
 * exame será exigido, para agendar o exame antes da data (D5.3). Nada é gravado.
 */
export async function previewAssignmentRiskChange(
  ctx: TenantContext,
  employeeId: string,
  input: unknown,
) {
  const values = assignmentPreviewSchema.parse(input ?? {});
  const result = await repo.previewAssignmentRiskChange(ctx, employeeUuid(employeeId), {
    gesId: values.gesId ?? null,
    jobRoleId: values.jobRoleId ?? null,
  });
  if (!result.medicine || !result.comparison)
    return {
      medicine: false as const,
      outcome: null,
      examRequired: null,
      message:
        "A empresa não tem o serviço de Medicina habilitado: o sistema não compara os riscos para o exame de mudança de riscos.",
      previousRisks: null,
      newRisks: null,
    };
  const { examRequired, message } = previewMessage(result.comparison);
  return {
    medicine: true as const,
    outcome: result.comparison.outcome,
    examRequired,
    message,
    previousRisks: result.comparison.previousRisks,
    newRisks: result.comparison.newRisks,
  };
}

/** Avaliação do coordenador em vigor (exige ou dispensa, com justificativa). */
export async function recordRiskChangeAssessment(
  ctx: TenantContext,
  changeId: string,
  input: unknown,
) {
  return repo.recordRiskChangeAssessment(
    ctx,
    changeUuid(changeId),
    riskChangeAssessmentSchema.parse(input),
    todayInSaoPaulo(),
  );
}
