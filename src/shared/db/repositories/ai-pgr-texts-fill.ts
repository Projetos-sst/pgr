import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import type { PgrTextsFillContext } from "@/shared/domains/pgr/ai-pgr-texts-fill";

import { withOrg } from "../with-org";
import { companies } from "../schema/companies";
import { ges } from "../schema/ges";
import { gesJobRoles } from "../schema/ges-job-roles";
import { jobRoles } from "../schema/job-roles";
import { pgr, pgrGes } from "../schema/pgr";
import { workUnits } from "../schema/work-units";
import { assertCompanyModuleTx } from "./company-modules";

export async function fetchPgrTextsFillContext(
  orgId: string,
  pgrId: string,
): Promise<PgrTextsFillContext | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        companyId: companies.id,
        mainActivity: companies.mainActivity,
        cnae: companies.cnae,
        riskGrade: companies.riskGrade,
        workUnitType: workUnits.type,
        workUnitDescription: workUnits.description,
      })
      .from(pgr)
      .innerJoin(
        companies,
        and(eq(companies.id, pgr.companyId), eq(companies.orgId, orgId)),
      )
      .leftJoin(
        workUnits,
        and(eq(workUnits.id, pgr.workUnitId), eq(workUnits.orgId, orgId)),
      )
      .where(and(eq(pgr.orgId, orgId), eq(pgr.id, pgrId)))
      .limit(1);
    if (!row) return null;
    await assertCompanyModuleTx(tx, orgId, row.companyId, "pgr");

    const groups = await tx
      .select({ id: ges.id, name: ges.name, processDescription: ges.processDescription })
      .from(pgrGes)
      .innerJoin(ges, and(eq(ges.id, pgrGes.gesId), eq(ges.orgId, orgId)))
      .where(and(eq(pgrGes.orgId, orgId), eq(pgrGes.pgrId, pgrId)))
      .orderBy(asc(ges.name));

    const roles =
      groups.length === 0
        ? []
        : await tx
            .selectDistinct({ title: jobRoles.title })
            .from(gesJobRoles)
            .innerJoin(
              jobRoles,
              and(eq(jobRoles.id, gesJobRoles.jobRoleId), eq(jobRoles.orgId, orgId)),
            )
            .where(
              and(
                eq(gesJobRoles.orgId, orgId),
                inArray(
                  gesJobRoles.gesId,
                  groups.map((group) => group.id),
                ),
              ),
            )
            .orderBy(asc(jobRoles.title));

    return {
      company: {
        mainActivity: row.mainActivity,
        cnae: row.cnae,
        riskGrade: row.riskGrade,
      },
      workUnit:
        row.workUnitDescription !== null
          ? { type: row.workUnitType, description: row.workUnitDescription }
          : null,
      ges: groups.map(({ name, processDescription }) => ({ name, processDescription })),
      roles: roles.map((role) => role.title),
    };
  });
}
