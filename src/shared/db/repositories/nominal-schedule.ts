import "server-only";

import { and, asc, eq, inArray, isNull, lt, max, sql } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type {
  NominalScheduleEmployee,
  NominalScheduleExam,
  NominalScheduleProcedure,
} from "@/shared/domains/medicine/nominal-schedule";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg } from "../with-org";
import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import { ges } from "../schema/ges";
import { healthExamProcedures, healthExams } from "../schema/health-exams";
import { jobRoles } from "../schema/job-roles";
import { standaloneComplementaryProcedures as standalone } from "../schema/standalone-procedures";
import { activeHealthExam } from "./health-exams";
import { assertCompanyModuleTx } from "./company-modules";
import { effectiveGesId, effectiveGesMapTx } from "./ges-lineage";

/**
 * Fontes do cronograma nominal do PCMSO (questionário do médico, P2): trabalhadores da empresa
 * (nome, GES, função, admissão, situação) e a data do último exame de cada um NA EMPRESA (MED-07),
 * mais a do último admissional na empresa (F6a).
 * Só datas: nenhum resultado, aptidão ou diagnóstico sai daqui. Empresa do tenant e com o módulo
 * de Medicina (o mesmo gate do plano de exames).
 */
export async function loadNominalScheduleSources(
  ctx: TenantContext,
  companyId: string,
  /**
   * NOB-110 (F5a, §4.3): só fatos ANTES desta data (a linha de base do cronograma anual é
   * calculada "na abertura do ciclo"). Sem ela, todos os fatos.
   */
  options: { factsBefore?: string } = {},
): Promise<{
  employees: NominalScheduleEmployee[];
  examsByEmployee: Record<string, NominalScheduleExam[]>;
  proceduresByEmployee: Record<string, NominalScheduleProcedure[]>;
}> {
  const before = (column: Parameters<typeof lt>[0]) =>
    options.factsBefore ? lt(column, options.factsBefore) : sql`true`;
  return withOrg(ctx.tenantId, async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.orgId, ctx.tenantId), eq(companies.id, companyId)))
      .limit(1);
    if (!company) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, companyId, "medicine");
    const assigned = await tx
      .select({
        id: employees.id,
        name: employees.fullName,
        status: employees.status,
        gesId: employees.gesId,
        gesName: ges.name,
        jobRoleTitle: jobRoles.title,
        admissionDate: employees.admissionDate,
      })
      .from(employees)
      .leftJoin(ges, and(eq(ges.id, employees.gesId), eq(ges.orgId, employees.orgId)))
      .leftJoin(
        jobRoles,
        and(eq(jobRoles.id, employees.jobRoleId), eq(jobRoles.orgId, employees.orgId)),
      )
      .where(
        and(
          eq(employees.orgId, ctx.tenantId),
          eq(employees.companyId, companyId),
          eq(employees.status, "active"),
        ),
      )
      .orderBy(asc(employees.fullName), asc(employees.id));
    const effective = await effectiveGesMapTx(tx, ctx.tenantId, companyId);
    const rows = assigned.map((row) => ({
      ...row,
      gesId: effectiveGesId(effective, row.gesId),
    }));
    const ids = rows.map((row) => row.id);
    const exams = ids.length
      ? await tx
          .select({
            employeeId: healthExams.employeeId,
            performedAt: max(healthExams.performedAt),
          })
          .from(healthExams)
          .where(
            and(
              eq(healthExams.orgId, ctx.tenantId),
              eq(healthExams.companyId, companyId),
              inArray(healthExams.employeeId, ids),
              activeHealthExam(),
              before(healthExams.performedAt),
            ),
          )
          .groupBy(healthExams.employeeId)
      : [];
    // NOB-110 (F6a, lacuna 4): o último exame ADMISSIONAL (não anulado) na empresa. Só ele tira a
    // linha do admissional do cronograma; um periódico não a apaga (NR-7 7.5.8 I).
    const admissionals = ids.length
      ? await tx
          .select({
            employeeId: healthExams.employeeId,
            performedAt: max(healthExams.performedAt),
          })
          .from(healthExams)
          .where(
            and(
              eq(healthExams.orgId, ctx.tenantId),
              eq(healthExams.companyId, companyId),
              inArray(healthExams.employeeId, ids),
              eq(healthExams.examType, "admissional"),
              activeHealthExam(),
              before(healthExams.performedAt),
            ),
          )
          .groupBy(healthExams.employeeId)
      : [];
    const examsByEmployee: Record<string, NominalScheduleExam[]> = {};
    for (const exam of exams)
      if (exam.performedAt)
        examsByEmployee[exam.employeeId] = [{ performedAt: exam.performedAt, companyId }];
    for (const exam of admissionals)
      if (exam.performedAt)
        (examsByEmployee[exam.employeeId] ??= []).push({
          performedAt: exam.performedAt,
          companyId,
          examType: "admissional",
        });
    // Último de cada procedimento complementar por trabalhador NA EMPRESA (código e, no 9999, a
    // descrição): o periódico do complementar parte dele. Só datas; a situação do resultado não
    // importa e o resultado nunca é lido.
    const procedures = ids.length
      ? await tx
          .select({
            employeeId: healthExams.employeeId,
            procedureCode: healthExamProcedures.procedureCode,
            otherDescription: healthExamProcedures.otherDescription,
            performedAt: max(healthExamProcedures.performedAt),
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
              eq(healthExamProcedures.orgId, ctx.tenantId),
              eq(healthExamProcedures.companyId, companyId),
              inArray(healthExams.employeeId, ids),
              activeHealthExam(),
              before(healthExamProcedures.performedAt),
            ),
          )
          .groupBy(
            healthExams.employeeId,
            healthExamProcedures.procedureCode,
            healthExamProcedures.otherDescription,
          )
      : [];
    // NOB-110 (F2d, D1.5): o complementar realizado SEM exame clínico (não anulado) também é
    // fato do cronograma: conta para o "último do mesmo procedimento". Só a data; nunca entra no
    // aproveitamento do ASO.
    const standaloneRows = ids.length
      ? await tx
          .select({
            employeeId: standalone.employeeId,
            procedureCode: standalone.procedureCode,
            otherDescription: standalone.otherDescription,
            performedAt: max(standalone.performedAt),
          })
          .from(standalone)
          .where(
            and(
              eq(standalone.orgId, ctx.tenantId),
              eq(standalone.companyId, companyId),
              inArray(standalone.employeeId, ids),
              isNull(standalone.annulledAt),
              before(standalone.performedAt),
            ),
          )
          .groupBy(
            standalone.employeeId,
            standalone.procedureCode,
            standalone.otherDescription,
          )
      : [];
    const proceduresByEmployee: Record<string, NominalScheduleProcedure[]> = {};
    for (const p of [...procedures, ...standaloneRows])
      if (p.performedAt)
        (proceduresByEmployee[p.employeeId] ??= []).push({
          procedureCode: p.procedureCode,
          otherDescription: p.otherDescription,
          performedAt: p.performedAt,
          companyId,
        });
    return { employees: rows, examsByEmployee, proceduresByEmployee };
  });
}
