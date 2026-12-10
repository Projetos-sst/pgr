import "server-only";

import { and, asc, eq, inArray, max } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type {
  NominalScheduleEmployee,
  NominalScheduleExam,
} from "@/shared/domains/medicine/nominal-schedule";
import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg } from "../with-org";
import { companies } from "../schema/companies";
import { employees } from "../schema/employees";
import { ges } from "../schema/ges";
import { healthExams } from "../schema/health-exams";
import { jobRoles } from "../schema/job-roles";
import { assertCompanyModuleTx } from "./company-modules";

/**
 * Fontes do cronograma nominal do PCMSO (questionário do médico, P2): trabalhadores da empresa
 * (nome, GES, função, admissão, situação) e a data do último exame de cada um NA EMPRESA (MED-07).
 * Só datas: nenhum resultado, aptidão ou diagnóstico sai daqui. Empresa do tenant e com o módulo
 * de Medicina (o mesmo gate do plano de exames).
 */
export async function loadNominalScheduleSources(
  ctx: TenantContext,
  companyId: string,
): Promise<{
  employees: NominalScheduleEmployee[];
  examsByEmployee: Record<string, NominalScheduleExam[]>;
}> {
  return withOrg(ctx.tenantId, async (tx) => {
    const [company] = await tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.orgId, ctx.tenantId), eq(companies.id, companyId)))
      .limit(1);
    if (!company) throw new NotFoundError();
    await assertCompanyModuleTx(tx, ctx.tenantId, companyId, "medicine");
    const rows = await tx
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
            ),
          )
          .groupBy(healthExams.employeeId)
      : [];
    const examsByEmployee: Record<string, NominalScheduleExam[]> = {};
    for (const exam of exams)
      if (exam.performedAt)
        examsByEmployee[exam.employeeId] = [
          { performedAt: exam.performedAt, companyId },
        ];
    return { employees: rows, examsByEmployee };
  });
}
