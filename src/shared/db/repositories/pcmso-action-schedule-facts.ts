import "server-only";

import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  ne,
  sql,
} from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type {
  OnDemandPending,
  PendingPerson,
  ScheduleFacts,
} from "@/shared/domains/medicine/action-schedule";
import type { ReturnExamRef } from "@/shared/domains/medicine/absences";
import { onDemandPendings } from "@/shared/domains/medicine/action-schedule-realization";
import { companyRiskChangesTx } from "./employee-assignment-changes";
import type { RiskGrade } from "@/shared/domains/medicine/nr7-schedule-rules";

import { withOrg, type TenantTransaction } from "../with-org";
import { companies } from "../schema/companies";
import { employeeAbsences as absences } from "../schema/employee-absences";
import { employees } from "../schema/employees";
import { ges } from "../schema/ges";
import { companyHealthCampaigns as campaigns } from "../schema/health-campaigns";
import { healthExamProcedures, healthExams } from "../schema/health-exams";
import { jobRoles } from "../schema/job-roles";
import {
  pcmsoAnalyticalReportEvents as reportEvents,
  pcmsoAnalyticalReports as reports,
} from "../schema/pcmso-analytical-reports";
import { pcmsoDocuments, pcmsoSignedDocuments } from "../schema/pcmso-documents";
import { standaloneComplementaryProcedures as standalone } from "../schema/standalone-procedures";
import { activeHealthExam } from "./health-exams";

/**
 * Fatos do sistema para o realizado do cronograma anual (NOB-110, F5a, §4.4): só datas, tipos e
 * códigos de exames e procedimentos (sem resultado, aptidão ou conclusão), situação e data das
 * campanhas, datas de assinatura e prévia do PCMSO e do relatório analítico. Sempre como o ator da
 * sessão (as policies de cada tabela valem); quem chama já conferiu empresa, Medicina e escopo.
 */
function actorTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) {
  return withOrg(ctx.tenantId, async (tx) => {
    await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
    return fn(tx);
  });
}

const spDate = (column: unknown) =>
  sql<string>`((${column}) at time zone 'America/Sao_Paulo')::date::text`;

export async function loadScheduleFactsTx(
  tx: TenantTransaction,
  orgId: string,
  companyId: string,
  window: { from: string; to: string },
): Promise<ScheduleFacts> {
  const examRows = await tx
    .select({
      employeeId: healthExams.employeeId,
      examType: healthExams.examType,
      performedAt: healthExams.performedAt,
    })
    .from(healthExams)
    .where(
      and(
        eq(healthExams.orgId, orgId),
        eq(healthExams.companyId, companyId),
        gte(healthExams.performedAt, window.from),
        lte(healthExams.performedAt, window.to),
        activeHealthExam(),
      ),
    );
  const procedureRows = await tx
    .select({
      employeeId: healthExams.employeeId,
      procedureCode: healthExamProcedures.procedureCode,
      otherDescription: healthExamProcedures.otherDescription,
      performedAt: healthExamProcedures.performedAt,
    })
    .from(healthExamProcedures)
    .innerJoin(
      healthExams,
      and(
        eq(healthExams.id, healthExamProcedures.healthExamId),
        eq(healthExams.orgId, healthExamProcedures.orgId),
        eq(healthExams.companyId, healthExamProcedures.companyId),
      ),
    )
    .where(
      and(
        eq(healthExamProcedures.orgId, orgId),
        eq(healthExamProcedures.companyId, companyId),
        gte(healthExamProcedures.performedAt, window.from),
        lte(healthExamProcedures.performedAt, window.to),
        activeHealthExam(),
      ),
    );
  const standaloneRows = await tx
    .select({
      employeeId: standalone.employeeId,
      procedureCode: standalone.procedureCode,
      otherDescription: standalone.otherDescription,
      performedAt: standalone.performedAt,
    })
    .from(standalone)
    .where(
      and(
        eq(standalone.orgId, orgId),
        eq(standalone.companyId, companyId),
        gte(standalone.performedAt, window.from),
        lte(standalone.performedAt, window.to),
        isNull(standalone.annulledAt),
      ),
    );
  const campaignRows = await tx
    .select({
      id: campaigns.id,
      theme: campaigns.theme,
      status: campaigns.status,
      performedOn: campaigns.performedOn,
    })
    .from(campaigns)
    .where(and(eq(campaigns.orgId, orgId), eq(campaigns.companyId, companyId)));
  const signatures = await tx
    .select({
      signedOn: pcmsoSignedDocuments.signedOn,
      replacesId: pcmsoSignedDocuments.replacesId,
      changeKind: pcmsoSignedDocuments.changeKind,
    })
    .from(pcmsoSignedDocuments)
    .where(
      and(
        eq(pcmsoSignedDocuments.orgId, orgId),
        eq(pcmsoSignedDocuments.companyId, companyId),
        gte(pcmsoSignedDocuments.signedOn, window.from),
        lte(pcmsoSignedDocuments.signedOn, window.to),
      ),
    );
  const previews = await tx
    .select({ generatedOn: spDate(pcmsoDocuments.generatedAt) })
    .from(pcmsoDocuments)
    .where(and(eq(pcmsoDocuments.orgId, orgId), eq(pcmsoDocuments.companyId, companyId)));
  const voided = tx
    .select({ id: reportEvents.voidsId })
    .from(reportEvents)
    .where(and(eq(reportEvents.orgId, orgId), isNotNull(reportEvents.voidsId)));
  const reportEventRows = await tx
    .select({ kind: reportEvents.kind, on: reportEvents.occurredOn })
    .from(reportEvents)
    .where(
      and(
        eq(reportEvents.orgId, orgId),
        eq(reportEvents.companyId, companyId),
        inArray(reportEvents.kind, ["finalized", "presented"]),
        isNotNull(reportEvents.occurredOn),
        sql`${reportEvents.id} not in (${voided})`,
      ),
    );
  const reportPreviews = await tx
    .select({ generatedOn: spDate(reports.generatedAt) })
    .from(reports)
    .where(and(eq(reports.orgId, orgId), eq(reports.companyId, companyId)));
  const employeeRows = await tx
    .select({
      id: employees.id,
      status: employees.status,
      dismissalDate: employees.dismissalDate,
    })
    .from(employees)
    .where(and(eq(employees.orgId, orgId), eq(employees.companyId, companyId)));
  const inWindow = (d: string) => d >= window.from && d <= window.to;
  return {
    exams: examRows,
    procedures: [...procedureRows, ...standaloneRows],
    campaigns: campaignRows,
    pcmsoSignatures: signatures.map((s) => ({
      signedOn: s.signedOn,
      replaces: s.replacesId !== null,
      changeKind: s.changeKind,
    })),
    pcmsoPreviews: previews.filter((p) => inWindow(p.generatedOn)),
    reportFinalizations: reportEventRows
      .filter((e) => e.kind === "finalized" && e.on && inWindow(e.on))
      .map((e) => ({ on: e.on! })),
    reportPresentations: reportEventRows
      .filter((e) => e.kind === "presented" && e.on && inWindow(e.on))
      .map((e) => ({ on: e.on! })),
    reportPreviews: reportPreviews.filter((p) => inWindow(p.generatedOn)),
    employees: employeeRows,
  };
}

export async function loadScheduleFacts(
  ctx: TenantContext,
  companyId: string,
  window: { from: string; to: string },
): Promise<ScheduleFacts> {
  return actorTx(ctx, (tx) => loadScheduleFactsTx(tx, ctx.tenantId, companyId, window));
}

/**
 * Para as pendências (§7.2): nome, função e GES dos trabalhadores e as pendências sob demanda
 * (retorno ao trabalho com exame pendente, demissional sem exame, mudança de riscos sem exame),
 * só com datas.
 */
export async function loadPendingSources(
  ctx: TenantContext,
  companyId: string,
  period: { start: string; end: string },
  today: string,
): Promise<{ people: Record<string, PendingPerson>; onDemand: OnDemandPending[] }> {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    const [company] = await tx
      .select({ riskGrade: companies.riskGrade })
      .from(companies)
      .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)))
      .limit(1);
    const rows = await tx
      .select({
        id: employees.id,
        name: employees.fullName,
        status: employees.status,
        dismissalDate: employees.dismissalDate,
        gesName: ges.name,
        jobRoleTitle: jobRoles.title,
      })
      .from(employees)
      .leftJoin(ges, and(eq(ges.id, employees.gesId), eq(ges.orgId, employees.orgId)))
      .leftJoin(
        jobRoles,
        and(eq(jobRoles.id, employees.jobRoleId), eq(jobRoles.orgId, employees.orgId)),
      )
      .where(and(eq(employees.orgId, orgId), eq(employees.companyId, companyId)))
      .orderBy(asc(employees.fullName), asc(employees.id));
    const people: Record<string, PendingPerson> = {};
    for (const r of rows)
      people[r.id] = {
        name: r.name,
        functionAndGes: [
          r.jobRoleTitle ?? "Função não informada",
          r.gesName ?? "GES não informado",
        ].join(" · "),
      };
    const absenceRows = await tx
      .select({
        id: absences.id,
        employeeId: absences.employeeId,
        cause: absences.cause,
        workRelation: absences.workRelation,
        startsOn: absences.startsOn,
        endsOn: absences.endsOn,
        returnedOn: absences.returnedOn,
        cancelledAt: absences.cancelledAt,
        returnExamId: absences.returnExamId,
        returnExamLinkBasis: absences.returnExamLinkBasis,
      })
      .from(absences)
      .where(and(eq(absences.orgId, orgId), eq(absences.companyId, companyId)));
    const returnRows = absenceRows.length
      ? await tx
          .select({
            id: healthExams.id,
            employeeId: healthExams.employeeId,
            performedAt: healthExams.performedAt,
            linkedAbsenceId: absences.id,
          })
          .from(healthExams)
          .leftJoin(
            absences,
            and(
              eq(absences.orgId, healthExams.orgId),
              eq(absences.returnExamId, healthExams.id),
            ),
          )
          .where(
            and(
              eq(healthExams.orgId, orgId),
              inArray(healthExams.employeeId, [
                ...new Set(absenceRows.map((a) => a.employeeId)),
              ]),
              eq(healthExams.examType, "return_to_work"),
              activeHealthExam(),
            ),
          )
      : [];
    const returnExams: Record<string, ReturnExamRef[]> = {};
    for (const r of returnRows)
      (returnExams[r.employeeId] ??= []).push({
        id: r.id,
        performedAt: r.performedAt,
        linkedAbsenceId: r.linkedAbsenceId,
      });
    for (const list of Object.values(returnExams))
      list.sort((a, b) => b.performedAt.localeCompare(a.performedAt));
    const dismissed = rows.filter(
      (r) =>
        r.dismissalDate &&
        r.dismissalDate >= period.start &&
        r.dismissalDate <= period.end,
    );
    const dismissedIds = dismissed.map((r) => r.id);
    const lastClinical = dismissedIds.length
      ? await tx
          .select({
            employeeId: healthExams.employeeId,
            on: max(healthExams.performedAt),
          })
          .from(healthExams)
          .where(
            and(
              eq(healthExams.orgId, orgId),
              eq(healthExams.companyId, companyId),
              inArray(healthExams.employeeId, dismissedIds),
              ne(healthExams.examType, "dismissal"),
              activeHealthExam(),
            ),
          )
          .groupBy(healthExams.employeeId)
      : [];
    const withDismissalExam = dismissedIds.length
      ? await tx
          .select({ employeeId: healthExams.employeeId })
          .from(healthExams)
          .where(
            and(
              eq(healthExams.orgId, orgId),
              eq(healthExams.companyId, companyId),
              inArray(healthExams.employeeId, dismissedIds),
              eq(healthExams.examType, "dismissal"),
              activeHealthExam(),
            ),
          )
      : [];
    const hasDismissal = new Set(withDismissalExam.map((r) => r.employeeId));
    const last = new Map(lastClinical.map((r) => [r.employeeId, r.on]));
    const riskGrade = company?.riskGrade ?? null;
    const onDemand = onDemandPendings({
      period,
      today,
      absences: absenceRows,
      // NOB-110 (F6a, lacuna 5): mudanças de lotação com exame de mudança de riscos pendente.
      riskChanges: await companyRiskChangesTx(tx, orgId, companyId, today),
      returnExams,
      dismissals: dismissed.map((r) => ({
        employeeId: r.id,
        dismissalDate: r.dismissalDate!,
        lastClinicalExamOn: last.get(r.id) ?? null,
        hasDismissalExam: hasDismissal.has(r.id),
      })),
      riskGrade:
        riskGrade !== null && riskGrade >= 1 && riskGrade <= 4
          ? (riskGrade as RiskGrade)
          : null,
    });
    return { people, onDemand };
  });
}

/**
 * Para as ações padrão (§5.5): última assinatura arquivada do PCMSO, fim do período do último
 * relatório analítico finalizado (finalização não anulada) e as campanhas da empresa. Só datas e
 * textos de cadastro.
 */
export async function loadSuggestionSources(ctx: TenantContext, companyId: string) {
  return actorTx(ctx, async (tx) => {
    const orgId = ctx.tenantId;
    const [signed] = await tx
      .select({ on: max(pcmsoSignedDocuments.signedOn) })
      .from(pcmsoSignedDocuments)
      .where(
        and(
          eq(pcmsoSignedDocuments.orgId, orgId),
          eq(pcmsoSignedDocuments.companyId, companyId),
        ),
      );
    const voided = tx
      .select({ id: reportEvents.voidsId })
      .from(reportEvents)
      .where(and(eq(reportEvents.orgId, orgId), isNotNull(reportEvents.voidsId)));
    const [report] = await tx
      .select({ end: max(reports.periodEnd) })
      .from(reports)
      .innerJoin(
        reportEvents,
        and(eq(reportEvents.reportId, reports.id), eq(reportEvents.orgId, reports.orgId)),
      )
      .where(
        and(
          eq(reports.orgId, orgId),
          eq(reports.companyId, companyId),
          eq(reportEvents.kind, "finalized"),
          sql`${reportEvents.id} not in (${voided})`,
        ),
      );
    const campaignRows = await tx
      .select({
        id: campaigns.id,
        theme: campaigns.theme,
        catalogCode: campaigns.catalogCode,
        periodStart: campaigns.periodStart,
        periodEnd: campaigns.periodEnd,
        status: campaigns.status,
        responsibleName: campaigns.responsibleName,
        targetAudience: campaigns.targetAudience,
      })
      .from(campaigns)
      .where(and(eq(campaigns.orgId, orgId), eq(campaigns.companyId, companyId)));
    return {
      lastSignedPcmsoOn: signed?.on ?? null,
      lastFinalizedReportPeriodEnd: report?.end ?? null,
      campaigns: campaignRows,
    };
  });
}
