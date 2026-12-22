import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { riskClassificationSchema } from "@/shared/domains/pgr/methodology";
import type { GesRiskItem } from "@/shared/domains/pgr/ges-risks";
import {
  deriveRiskPlanCoverage,
  type PlanCoverageMeasure,
} from "@/shared/domains/pgr/plan-coverage";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import { withOrg } from "../with-org";
import { ges } from "../schema/ges";
import { controlMeasures, riskAssessments, risks } from "../schema/risks";
import { assertCompanyModuleTx } from "./company-modules";

type GesRiskPage = { limit: number; offset: number } | null;

export async function listGesRisks(
  orgId: string,
  gesId: string,
  params: PageParams = {},
): Promise<Paginated<GesRiskItem>> {
  return readGesRisks(orgId, gesId, resolvePageParams(params));
}

export async function listAllGesRisks(
  orgId: string,
  gesId: string,
): Promise<GesRiskItem[]> {
  const { rows } = await readGesRisks(orgId, gesId, null);
  return rows;
}

async function readGesRisks(
  orgId: string,
  gesId: string,
  page: GesRiskPage,
): Promise<Paginated<GesRiskItem>> {
  return withOrg(orgId, async (tx) => {
    const [parent] = await tx
      .select({ companyId: ges.companyId })
      .from(ges)
      .where(and(eq(ges.orgId, orgId), eq(ges.id, gesId)))
      .limit(1);
    if (!parent) throw new NotFoundError();
    await assertCompanyModuleTx(tx, orgId, parent.companyId, "pgr");

    const riskScope = and(eq(risks.orgId, orgId), eq(risks.gesId, gesId));
    const [counted] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(risks)
      .where(riskScope);
    const total = counted?.total ?? 0;

    const query = tx
      .select({
        id: risks.id,
        agentType: risks.agentType,
        hazard: risks.hazard,
        description: risks.description,
      })
      .from(risks)
      .where(riskScope)
      .orderBy(desc(risks.createdAt), desc(risks.id))
      .$dynamic();
    const pageRows = page
      ? await query.limit(page.limit).offset(page.offset)
      : await query;
    if (pageRows.length === 0) return { rows: [], total };

    const riskIds = pageRows.map((row) => row.id);

    const assessments = await tx
      .selectDistinctOn([riskAssessments.riskId], {
        riskId: riskAssessments.riskId,
        riskLevel: riskAssessments.riskLevel,
        result: riskAssessments.result,
      })
      .from(riskAssessments)
      .where(
        and(
          eq(riskAssessments.orgId, orgId),
          inArray(riskAssessments.riskId, riskIds),
          eq(riskAssessments.pendingValidation, false),
        ),
      )
      .orderBy(
        riskAssessments.riskId,
        desc(riskAssessments.assessedAt),
        desc(riskAssessments.createdAt),
      );
    const assessmentByRisk = new Map(assessments.map((row) => [row.riskId, row]));
    const pendingRows = await tx
      .selectDistinct({ riskId: riskAssessments.riskId })
      .from(riskAssessments)
      .where(
        and(
          eq(riskAssessments.orgId, orgId),
          inArray(riskAssessments.riskId, riskIds),
          eq(riskAssessments.pendingValidation, true),
        ),
      );
    const pendingRiskIds = new Set(
      pendingRows.map((row) => row.riskId).filter((id) => !assessmentByRisk.has(id)),
    );

    const measureRows = await tx
      .select({
        riskId: controlMeasures.riskId,
        applicable: controlMeasures.applicable,
        status: controlMeasures.status,
        actionResponsible: controlMeasures.actionResponsible,
        actionDeadline: controlMeasures.actionDeadline,
      })
      .from(controlMeasures)
      .where(
        and(eq(controlMeasures.orgId, orgId), inArray(controlMeasures.riskId, riskIds)),
      );
    const measuresByRisk = new Map<string, PlanCoverageMeasure[]>();
    for (const { riskId, ...measure } of measureRows) {
      const list = measuresByRisk.get(riskId) ?? [];
      list.push(measure);
      measuresByRisk.set(riskId, list);
    }

    const rows = pageRows.map((row): GesRiskItem => {
      const assessment = assessmentByRisk.get(row.id);
      const result = riskClassificationSchema.safeParse(assessment?.result).data ?? null;
      return {
        id: row.id,
        agentType: row.agentType,
        hazard: row.hazard,
        description: row.description,
        riskLevel: assessment?.riskLevel ?? null,
        result,
        coverage: deriveRiskPlanCoverage({
          result,
          measures: measuresByRisk.get(row.id) ?? [],
        }),
        ...(pendingRiskIds.has(row.id) ? { pendingAssessment: true } : {}),
      };
    });
    return { rows, total };
  });
}
