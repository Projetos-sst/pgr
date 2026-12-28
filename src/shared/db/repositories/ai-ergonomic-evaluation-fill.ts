import "server-only";

import { and, asc, eq } from "drizzle-orm";

import type { ErgonomicEvaluationFillContext } from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";

import { withOrg } from "../with-org";
import { ges } from "../schema/ges";
import { gesJobRoles } from "../schema/ges-job-roles";
import { jobRoles } from "../schema/job-roles";
import { risks } from "../schema/risks";
import { assertCompanyModuleTx } from "./company-modules";

export async function fetchErgonomicEvaluationFillContext(
  orgId: string,
  riskId: string,
): Promise<ErgonomicEvaluationFillContext | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        agentType: risks.agentType,
        hazard: risks.hazard,
        description: risks.description,
        sources: risks.sources,
        exposureTime: risks.exposureTime,
        possibleInjuries: risks.possibleInjuries,
        gesId: ges.id,
        gesName: ges.name,
        processDescription: ges.processDescription,
        lighting: ges.lighting,
        ventilation: ges.ventilation,
        otherCharacteristics: ges.otherCharacteristics,
        companyId: ges.companyId,
      })
      .from(risks)
      .innerJoin(ges, and(eq(ges.id, risks.gesId), eq(ges.orgId, orgId)))
      .where(and(eq(risks.orgId, orgId), eq(risks.id, riskId)))
      .limit(1);
    if (!row) return null;
    await assertCompanyModuleTx(tx, orgId, row.companyId, "pgr");

    const roles = await tx
      .select({
        title: jobRoles.title,
        sector: jobRoles.sector,
        workSchedule: jobRoles.workSchedule,
        description: jobRoles.description,
      })
      .from(gesJobRoles)
      .innerJoin(
        jobRoles,
        and(eq(jobRoles.id, gesJobRoles.jobRoleId), eq(jobRoles.orgId, orgId)),
      )
      .where(and(eq(gesJobRoles.orgId, orgId), eq(gesJobRoles.gesId, row.gesId)))
      .orderBy(asc(jobRoles.title));

    return {
      risk: {
        agentType: row.agentType,
        hazard: row.hazard,
        description: row.description,
        sources: row.sources,
        exposureTime: row.exposureTime,
        possibleInjuries: row.possibleInjuries,
      },
      ges: {
        name: row.gesName,
        processDescription: row.processDescription,
        lighting: row.lighting,
        ventilation: row.ventilation,
        otherCharacteristics: row.otherCharacteristics,
      },
      roles,
    };
  });
}
