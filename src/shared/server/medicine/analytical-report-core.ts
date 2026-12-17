import "server-only";

import { ForbiddenError } from "@/shared/auth/errors";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getCompanyById } from "@/shared/db/repositories/companies";
import { listCompanyCustodyTransfers } from "@/shared/db/repositories/medical-record-custody";
import { loadPcmsoStructureSources } from "@/shared/db/repositories/pcmso-structure";
import * as repo from "@/shared/db/repositories/pcmso-analytical-reports";
import type { Medico } from "@/shared/db/schema/medicos";
import {
  analyticalReportHash,
  analyticalReportPeriodSchema,
  countCats,
  countClinicalExams,
  periodIssues,
} from "@/shared/domains/medicine/analytical-report";
import { analyticalReportView } from "@/shared/domains/medicine/analytical-report-legacy-view";
import {
  effectiveReportEventIds,
  summarizeReportPresentation,
} from "@/shared/domains/medicine/analytical-report-presentation";
import {
  analyticalReportRevisionSchema,
  analyticalReportV5InputSchema,
  forecastNextPeriod,
  isAnalyticalDimension,
  NO_ALLOCATION_LABEL,
  nextPeriodOf,
  protectedSnapshotOf,
  simplificationEligibilityV5,
  workforceDivergences,
  workforceFigures,
  type AnalyticalReportRevisionValues,
  type AnalyticalReportV5Values,
  type CoordinatorChange,
  type ExposureSummary,
} from "@/shared/domains/medicine/analytical-report-v5";
import {
  analyticalCustodyTransfers,
  analyticalRegistration,
  composeAnalyticalReportV7,
} from "@/shared/domains/medicine/analytical-report-v7";
import { formatDateBr } from "@/shared/domains/medicine/aso-pdf-template";
import {
  pcmsoEstablishments,
  pcmsoHeadcount,
  pcmsoIdentification,
} from "@/shared/domains/medicine/pcmso-definitive";
import { canUseMedicalRisk } from "@/shared/domains/medicine/risk-sources";
import { addDays, addMonths } from "@/shared/domains/medicine/nr7-schedule-rules";
import { formatProfessionalRegistration } from "@/shared/domains/pgr/medicos";
import { requiredUuid } from "@/shared/domains/pgr/form-fields";
import { todayInSaoPaulo } from "@/shared/dates";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { loadProposalSources } from "./exam-proposal-core";
import { getNominalScheduleForCycle } from "./nominal-schedule-core";
import { analyticalScheduleAnnexFor } from "./pcmso-action-schedule-core";

const companyUuid = (id: string) => requiredUuid("Empresa inválida.").parse(id);
const reportUuid = (id: string) => requiredUuid("Relatório inválido.").parse(id);

/** Período sugerido: começa no dia seguinte ao último relatório e vai até 12 meses, sem passar de hoje. */
function suggestedPeriod(
  previous: { periodEnd: string } | null,
  today = todayInSaoPaulo(),
) {
  if (!previous) return null;
  const start = addDays(previous.periodEnd, 1);
  const yearEnd = addDays(addMonths(start, 12), -1);
  return { periodStart: start, periodEnd: yearEnd < today ? yearEnd : today };
}

/**
 * Efetivo previsto pela estrutura do PGR e a reconciliação com o cadastro, pela mesma regra do
 * PCMSO (`pcmsoHeadcount`): sem GES × função com número de trabalhadores, o previsto é null.
 */
async function plannedHeadcount(
  ctx: TenantContext,
  companyId: string,
  referenceDate: string,
) {
  const structure = await loadPcmsoStructureSources(ctx, companyId);
  const headcount = pcmsoHeadcount({ structure, scheduleEmployees: null, referenceDate });
  const planned = headcount.rows.some((r) => r.planned !== null)
    ? headcount.totalPlanned
    : null;
  return { structure, planned, headcount };
}

function coordinatorChange(
  coordinators: repo.AnalyticalReportData["coordinators"],
): CoordinatorChange {
  const distinct = new Set(coordinators.map((c) => c.medicoId));
  const list = coordinators
    .map(
      (c) =>
        `${c.name} (desde ${formatDateBr(c.startsOn)}${c.endsOn ? ` até ${formatDateBr(c.endsOn)}` : ""})`,
    )
    .join("; ");
  return {
    changed: distinct.size > 1,
    basis: list
      ? `Designações do coordenador do PCMSO no período: ${list}.`
      : "Nenhuma designação de coordenador registrada no período.",
  };
}

const EXPOSURE_AGENTS = new Set(["physical", "chemical", "biological", "ergonomic"]);

/** Riscos validados no PGR (só leitura, sem conclusão), para as condições da dispensa (D7). */
async function exposureSummary(
  ctx: TenantContext,
  companyId: string,
): Promise<ExposureSummary> {
  const sources = await loadProposalSources(ctx, companyId);
  const usable = sources
    .filter((s) => !s.superseded)
    .flatMap((s) => s.risks.filter((r) => canUseMedicalRisk(r.status, s.freshness)));
  return {
    hasValidatedSource: usable.length > 0,
    exposureRisks: usable.filter((r) => EXPOSURE_AGENTS.has(r.content.agentType)).length,
  };
}

export function listReports(ctx: TenantContext, companyId: string) {
  return repo.listAnalyticalReports(ctx, companyUuid(companyId));
}

export const ORIGINAL_ARCHIVE_NOTICE =
  "Arquivo original, como foi arquivado, para conferência do SHA-256. Tela, PDF e /view usam a visualização protegida. O original das versões v2 e v3 (proteção anterior à C-06) só é entregue à conta do médico coordenador; decisão final pendente (D8).";

/**
 * Coordenador vinculado e em vigor? Só para decidir o que a tela mostra; a escrita confere de novo
 * no servidor e na RLS.
 */
async function actorIsCoordinator(ctx: TenantContext, companyId: string) {
  try {
    await repo.getActorCoordinator(ctx, companyId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Arquivo original (conteúdo e hash arquivados, para conferência; D8), com aviso. O original v2/v3
 * tinha a proteção anterior à C-06 (a posição do "*" revelava valores): padrão conservador da
 * revisão F4 (achado 5), só a conta do coordenador o recebe; o restante da equipe usa `/view`.
 */
export async function getReport(ctx: TenantContext, id: string) {
  const row = await repo.getAnalyticalReport(ctx, reportUuid(id));
  if (
    analyticalReportView(row.content).legacyNotice &&
    !(await actorIsCoordinator(ctx, row.companyId))
  )
    throw new ForbiddenError(
      "O original desta versão (proteção estatística anterior) só é entregue ao médico coordenador. Use a visualização protegida (/view).",
    );
  return { ...row, archiveNotice: ORIGINAL_ARCHIVE_NOTICE };
}

/**
 * Visualização protegida de uma versão (tela, PDF e REST `/view`): v2/v3 com a proteção atual e
 * aviso de legado; registro de apresentação e situação da versão (fora do conteúdo e do hash).
 */
export async function getReportView(ctx: TenantContext, id: string) {
  const report = await repo.getAnalyticalReport(ctx, reportUuid(id));
  const view = analyticalReportView(report.content);
  const [versions, { events }] = await Promise.all([
    repo.listAnalyticalReports(ctx, report.companyId),
    repo.listReportEvents(ctx, report.companyId),
  ]);
  const own = events.filter((e) => e.reportId === report.id);
  const supersededBy = versions.find((v) => v.supersedesReportId === report.id) ?? null;
  const summary: repo.AnalyticalReportSummary = {
    id: report.id,
    orgId: report.orgId,
    companyId: report.companyId,
    version: report.version,
    status: report.status,
    periodStart: report.periodStart,
    periodEnd: report.periodEnd,
    previousReportId: report.previousReportId,
    supersedesReportId: report.supersedesReportId,
    revisionReason: report.revisionReason,
    schemaVersion: report.schemaVersion,
    contentSha256: report.contentSha256,
    authoredByMedicoId: report.authoredByMedicoId,
    generatedBy: report.generatedBy,
    generatedAt: report.generatedAt,
  };
  return {
    report: summary,
    schemaVersion: view.schemaVersion,
    content: view.content,
    legacyNotice: view.legacyNotice,
    isLatest: versions[0]?.id === report.id,
    supersededBy: supersededBy
      ? { id: supersededBy.id, version: supersededBy.version }
      : null,
    presentation: summarizeReportPresentation(own, report.id),
    /** A tela só mostra a retificação a quem pode executá-la (revisão F4, achado 4). */
    canRevise:
      versions[0]?.id === report.id && (await actorIsCoordinator(ctx, report.companyId)),
    finalizedAt: (() => {
      const ids = effectiveReportEventIds(own);
      return (
        own
          .filter((e) => e.kind === "finalized" && ids.has(e.id))
          .map((e) => e.recordedAt)
          .sort()
          .at(-1) ?? null
      );
    })(),
    events: own,
  };
}
export type AnalyticalReportView = Awaited<ReturnType<typeof getReportView>>;

/**
 * Contexto para elaborar o relatório (equipe e coordenador): período sugerido, relatório anterior,
 * enquadramento no 7.6.6, efetivo, troca de coordenador e, com período informado, os totais da
 * empresa (nunca a alínea c nem os recortes). Não grava nada.
 */
export async function getReportContext(
  ctx: TenantContext,
  companyId: string,
  period?: unknown,
) {
  const id = companyUuid(companyId);
  const latest = await repo.getLatestAnalyticalReport(ctx, id);
  const previous = latest
    ? {
        id: latest.id,
        version: latest.version,
        periodStart: latest.periodStart,
        periodEnd: latest.periodEnd,
      }
    : null;
  const suggestion = suggestedPeriod(latest);
  const chosen = period ? analyticalReportPeriodSchema.parse(period) : suggestion;
  if (!chosen)
    return {
      previous,
      suggestedPeriod: null,
      period: null,
      issues: [],
      eligibility: null,
      workforce: null,
      coordinatorChange: null,
      totals: null,
    };
  const data = await repo.loadAnalyticalReportData(ctx, id, chosen);
  const { planned } = await plannedHeadcount(ctx, id, todayInSaoPaulo());
  const clinical = countClinicalExams(data.clinicalRows);
  const workforce = workforceFigures({
    employees: data.employees,
    period: { start: chosen.periodStart, end: chosen.periodEnd },
    generatedOn: todayInSaoPaulo(),
    plannedPgr: planned,
    evaluatedWorkers: new Set(data.clinicalRows.map((r) => r.employeeId)).size,
  });
  return {
    previous,
    suggestedPeriod: suggestion,
    period: chosen,
    issues: periodIssues(chosen, latest),
    eligibility: simplificationEligibilityV5(data.company.riskGrade, {
      atGeneration: workforce.atGeneration,
      periodEnd: workforce.periodEnd,
      plannedPgr: planned,
    }),
    workforce: workforce.figures,
    coordinatorChange: coordinatorChange(data.coordinators),
    totals: {
      clinicalExams: clinical.total,
      unverifiedOrigin: data.unverifiedOrigin,
      complementaryExams: data.procedureRows.length,
      clinicalCodeIgnored: data.clinicalCodeIgnored,
      cats: data.catRows.length,
    },
  };
}

type PreviousRow = Awaited<ReturnType<typeof repo.getPreviousPeriodReport>>;

type ComposeArgs = {
  companyId: string;
  period: { periodStart: string; periodEnd: string };
  values: AnalyticalReportV5Values | AnalyticalReportRevisionValues;
  coordinator: Medico;
  previous: PreviousRow;
  revision: {
    supersedes: { id: string; version: number; content: unknown };
    /** Conteúdos das versões ainda mais antigas do mesmo período. */
    earlier: readonly unknown[];
    reason: string;
  } | null;
};

/**
 * Monta o conteúdo v7 com os dados reais (mesma regra para versão nova e retificação): o v5 inteiro,
 * o anexo do cronograma anual (v6, F5b), a inscrição e os termos de transferência do período (v7).
 */
async function composeFromDatabase(ctx: TenantContext, args: ComposeArgs) {
  const { companyId: id, period, values } = args;
  const data = await repo.loadAnalyticalReportData(ctx, id, period, values.dimension);
  const today = todayInSaoPaulo();
  const [company, { structure, planned, headcount }, exposures, custodyTerms] =
    await Promise.all([
      getCompanyById(ctx.tenantId, id),
      plannedHeadcount(ctx, id, today),
      exposureSummary(ctx, id),
      listCompanyCustodyTransfers(ctx, id),
    ]);
  if (!company) throw new NotFoundError();
  const workforce = workforceFigures({
    employees: data.employees,
    period: { start: period.periodStart, end: period.periodEnd },
    generatedOn: today,
    plannedPgr: planned,
    evaluatedWorkers: new Set(data.clinicalRows.map((r) => r.employeeId)).size,
  });
  const eligibility = simplificationEligibilityV5(data.company.riskGrade, {
    atGeneration: workforce.atGeneration,
    periodEnd: workforce.periodEnd,
    plannedPgr: planned,
  });
  if (values.simplified && !eligibility.eligible)
    throw new ValidationError(
      `O relatório simplificado (só alíneas a e b) não se aplica: ${eligibility.basis}`,
    );
  if (args.previous && !values.simplified && !values.variationDiscussion)
    throw new ValidationError(
      "Há relatório anterior: a discussão sobre as variações dos resultados é obrigatória e deve ser escrita pelo médico coordenador (NR-7 7.6.2 f).",
    );
  const change = coordinatorChange(data.coordinators);
  if (change.changed && !values.transferredRecords)
    throw new ValidationError(
      "Houve troca de médico responsável no período: declare a situação dos prontuários recebidos do médico anterior (NR-7 7.6.3 e 7.6.4).",
    );
  if (!change.changed && values.transferredRecords)
    throw new ValidationError(
      "Sem troca de médico responsável no período: não há prontuários transferidos a declarar.",
    );
  const groupOf = new Map(data.employees.map((e) => [e.id, e.group]));
  const nextCycle = await getNominalScheduleForCycle(
    ctx,
    id,
    nextPeriodOf(period.periodEnd),
  );
  const identification = pcmsoIdentification({
    nomeFantasia: company.nomeFantasia,
    phone: company.phone,
    address: {
      street: company.street,
      number: company.number,
      complement: company.complement,
      district: company.district,
      city: company.city,
      state: company.state,
      zipCode: company.zipCode,
    },
  });
  const previousView = args.previous ? analyticalReportView(args.previous.content) : null;
  // v6 (F5b §8.2): anexo programado × realizado dos ciclos que cruzam o período (só agregado).
  const schedule = await analyticalScheduleAnnexFor(ctx, id, period, today);
  // v7 (§13, resíduos 9 e 12): inscrição (CAEPF quando é a escolhida) e termos de transferência
  // de prontuários do período, só data e situação.
  return composeAnalyticalReportV7(
    {
      period,
      generatedOn: today,
      company: {
        razaoSocial: company.razaoSocial,
        cnpj: company.cnpj,
        nomeFantasia: identification.nomeFantasia,
        cnae: company.cnae ?? null,
        mainActivity: company.mainActivity ?? null,
        riskGrade: company.riskGrade ?? null,
        address: identification.address,
        phone: identification.phone,
      },
      establishments: pcmsoEstablishments(structure).items,
      author: {
        name: args.coordinator.name,
        registration: formatProfessionalRegistration(args.coordinator),
      },
      simplified: values.simplified,
      dimension: values.dimension,
      // Sem o id: o conteúdo nunca guarda identificador de pessoa.
      employees: data.employees.map((e) => ({
        status: e.status,
        admissionDate: e.admissionDate,
        dismissalDate: e.dismissalDate,
        group: e.group,
      })),
      headcount: {
        basis:
          planned === null
            ? "A estrutura do PGR não traz GES × função com o número de trabalhadores."
            : "Efetivo previsto pela estrutura do PGR (soma dos trabalhadores por GES × função).",
        divergences: workforceDivergences({
          headcount,
          generatedOn: today,
          atGeneration: workforce.atGeneration,
          periodEnd: { date: period.periodEnd, value: workforce.periodEnd },
        }),
        plannedPgr: planned,
      },
      clinicalRows: data.clinicalRows,
      unverifiedOrigin: data.unverifiedOrigin,
      procedureRows: data.procedureRows,
      clinicalCodeIgnored: data.clinicalCodeIgnored,
      cats: countCats(data.catRows, data.catsWithoutIssueDate),
      previous:
        args.previous && previousView
          ? {
              id: args.previous.id,
              version: args.previous.version,
              periodStart: args.previous.periodStart,
              periodEnd: args.previous.periodEnd,
              content: previousView.content,
              notice: args.previous.finalized
                ? null
                : `O relatório anterior (versão ${args.previous.version}) não foi finalizado pelo médico responsável: a comparação usa a versão mais recente daquele período.`,
            }
          : null,
      revision: args.revision
        ? {
            supersedes: {
              id: args.revision.supersedes.id,
              version: args.revision.supersedes.version,
              snapshot: protectedSnapshotOf(
                analyticalReportView(args.revision.supersedes.content).content,
              ),
              earlier: args.revision.earlier.map((content) =>
                protectedSnapshotOf(analyticalReportView(content).content),
              ),
            },
            reason: args.revision.reason,
          }
        : null,
      variationDiscussion: values.variationDiscussion ?? null,
      insufficiencyNote: values.insufficiencyNote ?? null,
      coordinatorChange: change,
      transferredRecords: values.transferredRecords ?? null,
      workRelatedDiseaseNote: values.workRelatedDiseaseNote ?? null,
      forecast: forecastNextPeriod(
        nextCycle,
        (employeeId) => groupOf.get(employeeId) ?? NO_ALLOCATION_LABEL,
        values.forecastEstimates ?? [],
      ),
      pcmsoVersions: data.pcmsoVersions,
      exposures,
    },
    schedule,
    {
      registration: analyticalRegistration(company),
      custodyTransfers: analyticalCustodyTransfers(period, custodyTerms),
    },
  );
}

/**
 * Elaboração pelo médico coordenador (7.6.2): só a conta vinculada à designação em vigor hoje e
 * com acesso à empresa inteira. Período contíguo ao último relatório; simplificação só se
 * enquadrada (7.6.6); com relatório anterior, a discussão das variações é obrigatória (texto do
 * médico). Arquiva uma prévia imutável (conteúdo v7).
 */
export async function generateReport(
  ctx: TenantContext,
  companyId: string,
  input: unknown,
) {
  const id = companyUuid(companyId);
  const values = analyticalReportV5InputSchema.parse(input);
  const coordinator = await repo.getActorCoordinator(ctx, id);
  const latest = await repo.getLatestAnalyticalReport(ctx, id);
  const issues = periodIssues(values, latest);
  if (issues.length) throw new ValidationError(issues.map((i) => i.message).join(" "));
  const period = { periodStart: values.periodStart, periodEnd: values.periodEnd };
  // D14: anterior = finalizado mais recente do período anterior; sem finalizado, o mais recente.
  const previous = latest
    ? await repo.getPreviousPeriodReport(ctx, id, values.periodStart)
    : null;
  const content = await composeFromDatabase(ctx, {
    companyId: id,
    period,
    values,
    coordinator,
    previous,
    revision: null,
  });
  return repo.insertAnalyticalReport(ctx, id, {
    ...period,
    previousReportId: previous?.id ?? null,
    content,
    contentSha256: analyticalReportHash(content),
  });
}

/**
 * Retificação (D9): nova versão do MESMO período que substitui a mais recente, com motivo. Mantém o
 * relatório anterior da versão substituída; células protegidas nela continuam protegidas, e
 * alterados/normais só saem se mudarem 0 ou pelo menos 3. A versão substituída fica arquivada.
 */
export async function reviseReport(ctx: TenantContext, reportId: string, input: unknown) {
  const values = analyticalReportRevisionSchema.parse(input);
  const target = await repo.getAnalyticalReport(ctx, reportUuid(reportId));
  const coordinator = await repo.getActorCoordinator(ctx, target.companyId);
  const versions = await repo.listAnalyticalReports(ctx, target.companyId);
  if (versions[0]?.id !== target.id)
    throw new ValidationError(
      "Só a versão mais recente do relatório analítico é retificada.",
    );
  const previousRow = target.previousReportId
    ? await repo.getAnalyticalReport(ctx, target.previousReportId)
    : null;
  // Mesmo aviso de anterior não finalizado da versão substituída (a escolha não muda).
  const notice = (target.content as { items?: { f?: { previousNotice?: unknown } } })
    ?.items?.f?.previousNotice;
  const period = { periodStart: target.periodStart, periodEnd: target.periodEnd };
  // O recorte da versão substituída vale na retificação: outro recorte no mesmo período publicaria
  // duas partições cruzadas dos mesmos trabalhadores (revisão F4, achado 2).
  const fixedDimension = (target.content as { dimension?: { key?: unknown } } | null)
    ?.dimension?.key;
  const revisionValues = isAnalyticalDimension(fixedDimension)
    ? { ...values, dimension: fixedDimension }
    : values;
  // Cadeia completa do período: o limiar de diferença vale contra TODAS as versões publicadas
  // (revisão F4, achado 1), não só contra a substituída.
  const earlier = await Promise.all(
    versions
      .filter(
        (v) =>
          v.id !== target.id &&
          v.periodStart === target.periodStart &&
          v.periodEnd === target.periodEnd,
      )
      .map((v) => repo.getAnalyticalReport(ctx, v.id)),
  );
  const content = await composeFromDatabase(ctx, {
    companyId: target.companyId,
    period,
    values: revisionValues,
    coordinator,
    previous: previousRow ? { ...previousRow, finalized: !notice } : null,
    revision: {
      supersedes: { id: target.id, version: target.version, content: target.content },
      earlier: earlier.map((row) => row.content),
      reason: values.revisionReason,
    },
  });
  return repo.insertAnalyticalReport(ctx, target.companyId, {
    ...period,
    previousReportId: target.previousReportId,
    content,
    contentSha256: analyticalReportHash(content),
    revision: { supersedesReportId: target.id, reason: values.revisionReason },
  });
}
