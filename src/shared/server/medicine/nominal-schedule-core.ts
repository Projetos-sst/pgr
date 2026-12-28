import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { getExamPlan, listExamPlans } from "@/shared/db/repositories/medical-exam-plans";
import { loadNominalScheduleSources } from "@/shared/db/repositories/nominal-schedule";
import {
  buildNominalSchedule,
  type NominalSchedule,
  type NominalSchedulePlanItem,
} from "@/shared/domains/medicine/nominal-schedule";
import { addDays, addMonths } from "@/shared/domains/medicine/nr7-schedule-rules";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";

const companyUuid = (id: string) => requiredUuid("Empresa inválida.").parse(id);

/** Itens do plano no formato do cronograma (inclusive clínica). */
export function schedulePlanItems(
  items: readonly {
    exposureGroup: string;
    jobRole: string;
    gesId: string | null;
    procedureCode: string;
    otherDescription: string | null;
    decision: "kept" | "removed";
    examTypes: NominalSchedulePlanItem["examTypes"];
    periodicityMonths: number | null;
    clinicName: string | null;
  }[],
): NominalSchedulePlanItem[] {
  return items.map((item) => ({
    exposureGroup: item.exposureGroup,
    jobRole: item.jobRole,
    gesId: item.gesId,
    procedureCode: item.procedureCode,
    otherDescription: item.otherDescription,
    decision: item.decision,
    examTypes: item.examTypes,
    periodicityMonths: item.periodicityMonths,
    clinicName: item.clinicName,
  }));
}

/**
 * Cronograma nominal VIVO (não congelado) da empresa: plano aprovado vigente × trabalhadores ativos
 * de hoje, com ciclo de 12 meses a partir de hoje (America/Sao_Paulo). Sem plano aprovado,
 * `plan: null` e nenhuma linha. Só nomes e exames previstos.
 */
/**
 * Cronograma nominal de um ciclo escolhido (plano aprovado × trabalhadores ativos hoje). Sem plano
 * aprovado: `null` (nenhum número é estimado). Usado pelos previstos do relatório analítico.
 */
export async function getNominalScheduleForCycle(
  ctx: TenantContext,
  companyId: string,
  cycle: { start: string; end: string },
): Promise<NominalSchedule | null> {
  const id = companyUuid(companyId);
  const [plans, sources] = await Promise.all([
    listExamPlans(ctx, id),
    loadNominalScheduleSources(ctx, id),
  ]);
  const approved = plans.find((plan) => plan.status === "approved") ?? null;
  if (!approved) return null;
  const plan = await getExamPlan(ctx, approved.id);
  return buildNominalSchedule({
    companyId: id,
    today: todayInSaoPaulo(),
    cycle,
    employees: sources.employees,
    lastExamsByEmployee: sources.examsByEmployee,
    lastProceduresByEmployee: sources.proceduresByEmployee,
    planItems: schedulePlanItems(plan.items),
  });
}

export async function getLiveNominalSchedule(
  ctx: TenantContext,
  companyId: string,
  /**
   * NOB-110 (F5a): meses de um ciclo do cronograma anual cadastrado (mesma empresa). Sem ele, 12
   * meses a partir de hoje.
   */
  options: { cycle?: { start: string; end: string } } = {},
): Promise<{
  plan: { id: string; version: number; approvedAt: Date | null } | null;
  schedule: NominalSchedule;
}> {
  const id = companyUuid(companyId);
  const today = todayInSaoPaulo();
  const cycle = options.cycle ?? { start: today, end: addDays(addMonths(today, 12), -1) };
  const [plans, sources] = await Promise.all([
    listExamPlans(ctx, id),
    loadNominalScheduleSources(ctx, id),
  ]);
  const approved = plans.find((plan) => plan.status === "approved") ?? null;
  const plan = approved ? await getExamPlan(ctx, approved.id) : null;
  return {
    plan: plan
      ? { id: plan.id, version: plan.version, approvedAt: plan.approvedAt }
      : null,
    schedule: buildNominalSchedule({
      companyId: id,
      today,
      cycle,
      employees: plan ? sources.employees : [],
      lastExamsByEmployee: sources.examsByEmployee,
      lastProceduresByEmployee: sources.proceduresByEmployee,
      planItems: plan ? schedulePlanItems(plan.items) : [],
    }),
  };
}
