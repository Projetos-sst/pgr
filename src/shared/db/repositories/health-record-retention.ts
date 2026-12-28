import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { NotFoundError } from "@/shared/errors/not-found-error";

import { withOrg } from "../with-org";
import { employees } from "../schema/employees";
import { healthExams } from "../schema/health-exams";
import { healthExamSpecificAptitudes } from "../schema/health-exam-specific-aptitudes";

export type HealthRecordGuardFacts = {
  employeeStatus: "active" | "on_leave" | "dismissed";
  dismissalDate: string | null;
  birthDate: string | null;
  lastRecordOn: string | null;
  ionizingRadiationAptitude: boolean;
};

/**
 * Datas que a guarda do prontuário precisa (NOB-110, F2a). Só datas e um indicador: nenhum
 * conteúdo clínico. O último registro vem de `health_record_last_activity` (0109, SECURITY DEFINER,
 * só o tenant da sessão), porque a equipe do escritório não lê o prontuário pela RLS.
 */
export async function getHealthRecordGuardFacts(
  orgId: string,
  employeeId: string,
): Promise<HealthRecordGuardFacts> {
  return withOrg(orgId, async (tx) => {
    const [employee] = await tx
      .select({
        status: employees.status,
        dismissalDate: employees.dismissalDate,
        birthDate: employees.birthDate,
      })
      .from(employees)
      .where(and(eq(employees.orgId, orgId), eq(employees.id, employeeId)))
      .limit(1);
    if (!employee) throw new NotFoundError("Funcionário não encontrado.");
    const [last] = (await tx.execute(
      sql`select public.health_record_last_activity(${orgId}, ${employeeId}::uuid)::text as d`,
    )) as unknown as { d: string | null }[];
    // Aptidão para radiação ionizante registrada em qualquer exame (anulado inclusive: o registro
    // continua no prontuário). Visível pela RLS de leitura do módulo Medicina da empresa.
    const [radiation] = await tx
      .select({ id: healthExamSpecificAptitudes.id })
      .from(healthExamSpecificAptitudes)
      .innerJoin(
        healthExams,
        and(
          eq(healthExams.id, healthExamSpecificAptitudes.healthExamId),
          eq(healthExams.orgId, healthExamSpecificAptitudes.orgId),
        ),
      )
      .where(
        and(
          eq(healthExamSpecificAptitudes.orgId, orgId),
          eq(healthExams.employeeId, employeeId),
          eq(healthExamSpecificAptitudes.activityCode, "ionizing_radiation"),
        ),
      )
      .limit(1);
    return {
      employeeStatus: employee.status,
      dismissalDate: employee.dismissalDate,
      birthDate: employee.birthDate,
      lastRecordOn: last?.d ?? null,
      ionizingRadiationAptitude: Boolean(radiation),
    };
  });
}
