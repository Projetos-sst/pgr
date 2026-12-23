import "server-only";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getCompanyById } from "@/shared/db/repositories/companies";
import { listExamPlans } from "@/shared/db/repositories/medical-exam-plans";
import { listEmployees } from "@/shared/db/repositories/employees";
import { listMedicos } from "@/shared/db/repositories/medicos";
import { listCoordinatorAssignments } from "@/shared/db/repositories/pcmso-coordinators";
import { buildExamProposal } from "@/shared/domains/medicine/exam-proposal";
import { criteriaCoverage } from "@/shared/domains/medicine/interpretation-criteria";
import { itemScheduleProblem, planRiskIds } from "@/shared/domains/medicine/exam-plan";
import { planningCycleFor } from "@/shared/domains/medicine/pcmso-composition";
import { checkPcmsoReadiness } from "@/shared/domains/medicine/pcmso-readiness";
import {
  pcmsoGesAnnexes,
  pcmsoRiskInventory,
} from "@/shared/domains/medicine/pcmso-definitive";
import { loadPcmsoStructureSources } from "@/shared/db/repositories/pcmso-structure";
import { listRiskAbsenceDeclarations } from "@/shared/db/repositories/risk-absence-declarations";
import { coordinatorInForceOn } from "@/shared/domains/medicine/pcmso-coordinators";
import { canUseMedicalRisk } from "@/shared/domains/medicine/risk-sources";
import { todayInSaoPaulo } from "@/shared/dates";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { PAGE_SIZE_MAX } from "@/shared/pagination";

import {
  getLatestAnalyticalReport,
  getLatestFinalizedAnalyticalReport,
} from "@/shared/db/repositories/pcmso-analytical-reports";
import {
  healthActionsTextPredatesCampaigns,
  pcmsoTextBlocksOnDefault,
} from "@/shared/domains/medicine/pcmso-text-template";
import { listPcmsoDocuments } from "@/shared/db/repositories/pcmso-documents";

import { loadProposalSources } from "./exam-proposal-core";
import {
  approvedPlannedProcedures,
  currentCriteria,
} from "./interpretation-criteria-core";
import { findCycleByStartMonth } from "@/shared/db/repositories/pcmso-action-schedule";
import { healthCampaignsInCycle } from "./health-campaigns-core";
import { getPcmsoExemption } from "./pcmso-exemption-core";
import { pcmsoExemptionReadinessMessage } from "@/shared/domains/medicine/pcmso-exemption";
import { currentTextBlocks } from "./pcmso-text-blocks-core";

/**
 * Conferência do PCMSO (NOB-148). As leituras sensíveis passam pelos repositórios de cada
 * domínio: inventário e coordenador conferem empresa, tenant e módulo Medicina (RLS).
 * O coordenador conferido é o **vigente hoje** (America/Sao_Paulo), data em que a conferência e a
 * prévia são produzidas (NOB-109): designação agendada para o futuro não conta; encerramento
 * agendado não tira quem segue vigente até lá.
 */
export async function getPcmsoReadiness(ctx: TenantContext, companyId: string) {
  const id = requiredUuid("Empresa inválida.").parse(companyId);
  const today = todayInSaoPaulo();
  return getPcmsoReadinessOn(ctx, id, today, {
    cycleStart: await cycleStartInForce(ctx, id, today),
  });
}

/**
 * Ciclo da conferência = o da geração (NOB-108): a empresa não tem data-base cadastrada; a
 * data-base é a da prévia mais recente cujo ciclo contém hoje. Sem prévia no ciclo, 12 meses a
 * partir de hoje (a mesma regra da geração quando a data-base informada é hoje).
 */
async function cycleStartInForce(
  ctx: TenantContext,
  companyId: string,
  today: string,
): Promise<string | undefined> {
  const docs = await listPcmsoDocuments(ctx, companyId);
  return docs.find((doc) => doc.cycleStart <= today && doc.cycleEnd >= today)?.cycleStart;
}

/**
 * Conferência numa data de referência calculada no servidor (nunca vinda do cliente): a geração
 * da prévia usa a mesma data na conferência e na composição.
 */
export async function getPcmsoReadinessOn(
  ctx: TenantContext,
  companyId: string,
  referenceDay: string,
  options: { cycleStart?: string } = {},
) {
  const id = requiredUuid("Empresa inválida.").parse(companyId);
  const company = await getCompanyById(ctx.tenantId, id);
  if (!company) throw new NotFoundError();
  const sources = await loadProposalSources(ctx, id);
  const cycle = planningCycleFor(options.cycleStart ?? referenceDay);
  const [
    history,
    active,
    onLeave,
    medicos,
    plans,
    planned,
    criteria,
    report,
    finalized,
    texts,
    campaigns,
    structure,
    absenceDeclarations,
    actionCycle,
  ] = await Promise.all([
    listCoordinatorAssignments(ctx, id),
    listEmployees(ctx.tenantId, { companyId: id, status: "active", pageSize: 1 }),
    listEmployees(ctx.tenantId, { companyId: id, status: "on_leave", pageSize: 1 }),
    listMedicos(ctx.tenantId, { status: "active", pageSize: PAGE_SIZE_MAX }),
    listExamPlans(ctx, id),
    approvedPlannedProcedures(ctx, id),
    currentCriteria(ctx, id),
    getLatestAnalyticalReport(ctx, id),
    getLatestFinalizedAnalyticalReport(ctx, id),
    currentTextBlocks(ctx, id),
    // Campanhas do ciclo (NOB-108): o da geração ou o da prévia vigente (ver cycleStartInForce).
    healthCampaignsInCycle(ctx, id, cycle),
    // Situação do inventário de riscos por GES (v7): estrutura e declarações de inexistência.
    loadPcmsoStructureSources(ctx, id),
    listRiskAbsenceDeclarations(ctx, id),
    // Cronograma anual (F5b §8.1): o ciclo cadastrado que começa no mês da data-base.
    findCycleByStartMonth(ctx, id, `${cycle.start.slice(0, 7)}-01`),
  ]);
  // NOB-110 (F6c1): dispensa do PCMSO (NR-01 1.8.6) só como aviso; a conferência segue igual.
  const exemption = await getPcmsoExemption(ctx, id);
  const approved = plans.find((plan) => plan.status === "approved") ?? null;
  const draft = plans.find((plan) => plan.status === "draft") ?? null;
  const inForce = coordinatorInForceOn(history, referenceDay);
  const current = inForce.kind === "in_force" ? inForce.assignment : null;
  const usable = sources
    .filter((source) => !source.superseded)
    .flatMap((source) =>
      source.risks.filter((risk) => canUseMedicalRisk(risk.status, source.freshness)),
    );
  const usableRisks = usable.map((risk) => ({
    description: risk.content.description,
    possibleInjuries: risk.content.possibleInjuries ?? null,
  }));
  // Mesma regra dos anexos do PCMSO: só a declaração formal é inexistência de riscos.
  const gesRiskInventory = pcmsoGesAnnexes({
    structure,
    risks: usable.map((risk) => ({
      exposureGroup: risk.content.exposureGroup,
      jobRole: risk.content.jobRole?.trim() ?? "",
      description: risk.content.description,
      agentType: risk.content.agentType,
      possibleInjuries: risk.content.possibleInjuries?.trim() || null,
    })),
    planItems: [],
    inventory: pcmsoRiskInventory(sources, absenceDeclarations),
  }).items.map((annex) => ({ ges: annex.ges, status: annex.riskStatus }));
  return checkPcmsoReadiness({
    companyId: id,
    company: {
      razaoSocial: company.razaoSocial,
      cnpj: company.cnpj,
      registrationType: company.registrationType,
      caepf: company.caepf,
      cnae: company.cnae,
      mainActivity: company.mainActivity,
      riskGrade: company.riskGrade,
    },
    activeEmployees: active.total + onLeave.total,
    pcmsoExemptionMessage: pcmsoExemptionReadinessMessage(exemption),
    coordinator: current
      ? {
          medicoName: current.medicoName,
          rqe: current.medicoRqe,
          rqeExceptionReason: current.rqeExceptionReason,
        }
      : null,
    coordinatorOverlap: inForce.kind === "overlap",
    proposal: buildExamProposal(sources),
    usableRisks,
    usableRiskIds: usable.map((risk) => risk.id),
    gesRiskInventory,
    activePhysicians: medicos.rows.filter((m) => m.profession === "physician").length,
    examPlan: {
      approved: approved
        ? {
            version: approved.version,
            sourceIds: planSourceIds(approved.basedOn),
            riskIds: planRiskIds(approved.basedOn),
          }
        : null,
      draftVersion: draft?.version ?? null,
    },
    analyticalReport: report
      ? {
          version: report.version,
          periodStart: report.periodStart,
          periodEnd: report.periodEnd,
        }
      : null,
    analyticalReportCited: finalized ? { version: finalized.version } : null,
    textBlocksOnDefault: pcmsoTextBlocksOnDefault(texts),
    healthActionsTextOutdated: healthActionsTextPredatesCampaigns(texts),
    annualActionCycle: {
      startMonth: `${cycle.start.slice(0, 7)}-01`,
      status: actionCycle?.status ?? null,
    },
    healthCampaigns: {
      cycleStart: cycle.start,
      cycleEnd: cycle.end,
      planned: campaigns.length,
    },
    interpretationCriteriaMissing: planned
      ? criteriaCoverage(planned.items, criteria).missing
      : null,
    examPlanSchedule: planned
      ? {
          missingTypes: planned.items.filter(
            (item) => itemScheduleProblem({ ...item, decision: "kept" }) !== null,
          ).length,
          withoutClinic: planned.items.filter((item) => !item.clinicId).length,
        }
      : null,
  });
}

/** Ids das fontes de risco gravados na proveniência do plano (`based_on.sources`). */
export function planSourceIds(basedOn: unknown): string[] {
  const sources = (basedOn as { sources?: { id?: unknown }[] } | null)?.sources;
  return Array.isArray(sources)
    ? sources.map((s) => s.id).filter((id): id is string => typeof id === "string")
    : [];
}
