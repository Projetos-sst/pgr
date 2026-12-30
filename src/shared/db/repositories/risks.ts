import "server-only";

import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";

import { z } from "zod";

import type { RiskValues, RiskListItem } from "@/shared/domains/pgr/risk";
import { riskAgentTypeLabel } from "@/shared/domains/pgr/risks";
import { table24CodeError } from "@/shared/domains/pgr/esocial-table24";
import {
  otherPgrLabel,
  RISK_IN_ISSUED_PGR_MESSAGE,
} from "@/shared/domains/pgr/risk-dependents";
import { AlreadySignedError } from "@/shared/errors/already-signed-error";
import { ValidationError } from "@/shared/errors/validation-error";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";
import {
  containsPattern,
  joinDescription,
  SELECT_OPTIONS_LIMIT,
  toOptionsPage,
  type RiskOptionsQuery,
  type SelectOptionsPage,
} from "@/shared/domains/platform/select-options";

import { withOrg, type TenantTransaction } from "../with-org";
import { controlMeasures, riskAssessments, risks, type Risk } from "../schema/risks";
import { actionPlans } from "../schema/action-plans";
import { ges } from "../schema/ges";
import { pgrGes } from "../schema/pgr";
import { psychosocialRisks } from "../schema/psychosocial";
import { auditedTenantWrite } from "./audited-write";
import { assertCompanyModuleTx } from "./company-modules";
import { inventoryDeleteGuardError } from "./inventory-delete-guard";
import { classifyGesPgrsTx } from "./pgr-issued";
import { activePlansWhere, cancelActivePlansTx, planOriginIs } from "./action-plans";

export type ListRisksParams = PageParams & {
  companyId?: string;
  workUnitId?: string;
  gesId?: string;
  search?: string;
};

function toRiskColumns(input: RiskValues) {
  return {
    gesId: input.gesId,
    agentType: input.agentType,
    hazard: input.hazard ?? null,
    description: input.description,
    sources: input.sources ?? null,
    propagation: input.propagation ?? null,
    exposureTime: input.exposureTime ?? null,
    possibleInjuries: input.possibleInjuries ?? null,
    noxiousAgentCode: input.noxiousAgentCode ?? null,
    measurementUnit: input.measurementUnit ?? null,
    concentrationIntensity: input.concentrationIntensity ?? null,
  };
}

/** Garante que o GES existe DENTRO do tenant (senão FK_NOT_FOUND). */
async function assertGesInTenant(
  tx: TenantTransaction,
  orgId: string,
  input: RiskValues,
): Promise<void> {
  const [row] = await tx
    .select({ id: ges.id, companyId: ges.companyId })
    .from(ges)
    .where(
      and(
        eq(ges.orgId, orgId),
        eq(ges.id, input.gesId),
        input.companyId ? eq(ges.companyId, input.companyId) : undefined,
        input.workUnitId ? eq(ges.workUnitId, input.workUnitId) : undefined,
      ),
    )
    .limit(1);
  if (!row) throw new ReferenceNotFoundError("ges");
  await assertCompanyModuleTx(tx, orgId, row.companyId, "pgr");
}

export async function listRisks(
  orgId: string,
  params: ListRisksParams = {},
): Promise<Paginated<RiskListItem>> {
  const { limit, offset } = resolvePageParams(params);
  const filters: SQL[] = [eq(risks.orgId, orgId)];
  if (params.gesId) filters.push(eq(risks.gesId, params.gesId));
  if (params.companyId) filters.push(eq(ges.companyId, params.companyId));
  if (params.workUnitId) filters.push(eq(ges.workUnitId, params.workUnitId));
  const search = params.search?.trim();
  if (search) filters.push(ilike(risks.description, containsPattern(search)));
  const where = and(...filters);

  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({
        id: risks.id,
        gesId: risks.gesId,
        gesName: ges.name,
        agentType: risks.agentType,
        description: risks.description,
        exposureTime: risks.exposureTime,
        measurementUnit: risks.measurementUnit,
      })
      .from(risks)
      .innerJoin(ges, and(eq(ges.id, risks.gesId), eq(ges.orgId, orgId)))
      .where(where)
      .orderBy(desc(risks.createdAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(risks)
      .innerJoin(ges, and(eq(ges.id, risks.gesId), eq(ges.orgId, orgId)))
      .where(where);
    return { rows, total };
  });
}

/**
 * Seletor de risco com busca (F8 · P11), pela descrição — origem do plano de ação (G-21).
 * `companyId`/`workUnitId`/`gesId` só restringem (pelo GES do risco). Escopo via RLS.
 */
export async function searchRiskOptions(
  orgId: string,
  query: RiskOptionsQuery,
): Promise<SelectOptionsPage> {
  const filters: SQL[] = [eq(risks.orgId, orgId)];
  if (query.gesId) filters.push(eq(risks.gesId, query.gesId));
  if (query.companyId) filters.push(eq(ges.companyId, query.companyId));
  if (query.workUnitId) filters.push(eq(ges.workUnitId, query.workUnitId));
  if (query.id) filters.push(eq(risks.id, query.id));
  if (query.q) filters.push(ilike(risks.description, containsPattern(query.q)));
  const rows = await withOrg(orgId, (tx) =>
    tx
      .select({
        id: risks.id,
        description: risks.description,
        agentType: risks.agentType,
        gesName: ges.name,
      })
      .from(risks)
      .innerJoin(ges, and(eq(ges.id, risks.gesId), eq(ges.orgId, orgId)))
      .where(and(...filters))
      .orderBy(asc(risks.description), asc(risks.id))
      .limit(SELECT_OPTIONS_LIMIT + 1),
  );
  return toOptionsPage(rows, (row) => ({
    value: row.id,
    label: row.description,
    description: joinDescription(row.gesName, riskAgentTypeLabel(row.agentType)),
  }));
}

export async function getRiskById(orgId: string, id: string): Promise<Risk | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(risks)
      .where(and(eq(risks.orgId, orgId), eq(risks.id, id)))
      .limit(1);
    return row ?? null;
  });
}

function assertTable24Code(input: RiskValues, previous?: string | null): void {
  const message = table24CodeError(input.agentType, input.noxiousAgentCode, previous);
  if (message !== null) throw new ValidationError(message, { noxiousAgentCode: message });
}

export async function createRisk(orgId: string, input: RiskValues): Promise<Risk> {
  return auditedTenantWrite(orgId, "risks.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      assertTable24Code(input);
      await assertGesInTenant(tx, orgId, input);
      const [row] = await tx
        .insert(risks)
        .values({ orgId, ...toRiskColumns(input) })
        .returning();
      return row;
    }),
  );
}

export async function createRisks(orgId: string, inputs: RiskValues[]): Promise<Risk[]> {
  if (inputs.length === 0) return [];
  return auditedTenantWrite(orgId, "risks.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      for (const input of inputs) {
        assertTable24Code(input);
        await assertGesInTenant(tx, orgId, input);
      }
      return tx
        .insert(risks)
        .values(
          inputs.map((input) => ({
            orgId,
            ...toRiskColumns(input),
            createdAt: sql`clock_timestamp()`,
          })),
        )
        .returning();
    }),
  );
}

export async function updateRisk(
  orgId: string,
  id: string,
  input: RiskValues,
): Promise<Risk | null> {
  return auditedTenantWrite(orgId, "risks.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      await assertGesInTenant(tx, orgId, input);
      const [saved] = await tx
        .select({ noxiousAgentCode: risks.noxiousAgentCode, agentType: risks.agentType })
        .from(risks)
        .where(and(eq(risks.orgId, orgId), eq(risks.id, id)))
        .limit(1);
      if (!saved) return null;
      assertTable24Code(
        input,
        saved.agentType === input.agentType ? saved.noxiousAgentCode : null,
      );
      const [row] = await tx
        .update(risks)
        .set({ ...toRiskColumns(input), updatedAt: new Date() })
        .where(and(eq(risks.orgId, orgId), eq(risks.id, id)))
        .returning();
      return row ?? null;
    }),
  );
}

function riskPlanOrigins(tx: TenantTransaction, orgId: string, riskId: string) {
  const measureIds = tx
    .select({ id: controlMeasures.id })
    .from(controlMeasures)
    .where(and(eq(controlMeasures.orgId, orgId), eq(controlMeasures.riskId, riskId)));
  return or(planOriginIs("risk", riskId), planOriginIs("control_measure", measureIds));
}

async function findLiveRisk(tx: TenantTransaction, orgId: string, id: string) {
  const [row] = await tx
    .select({ id: risks.id, gesId: risks.gesId })
    .from(risks)
    .where(and(eq(risks.orgId, orgId), eq(risks.id, id), isNull(risks.deletedAt)))
    .limit(1);
  return row ?? null;
}

export async function deleteRisk(
  orgId: string,
  id: string,
): Promise<{ cancelledPlans: number } | null> {
  return auditedTenantWrite(orgId, "risks.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const risk = await findLiveRisk(tx, orgId, id);
      if (!risk) return null;
      const { issued } = await classifyGesPgrsTx(tx, orgId, risk.gesId);
      if (issued.length > 0) throw new AlreadySignedError(RISK_IN_ISSUED_PGR_MESSAGE);
      const cancelledPlans = await cancelActivePlansTx(
        tx,
        orgId,
        riskPlanOrigins(tx, orgId, id),
      );
      await tx
        .update(psychosocialRisks)
        .set({ riskId: null, updatedAt: new Date() })
        .where(
          and(eq(psychosocialRisks.orgId, orgId), eq(psychosocialRisks.riskId, risk.id)),
        );
      const [row] = await tx
        .select({
          deleted: sql<boolean>`public.soft_delete_risk(${orgId}, ${risk.id}::uuid)`,
        })
        .from(risks)
        .where(and(eq(risks.orgId, orgId), eq(risks.id, risk.id)));
      return row?.deleted ? { cancelledPlans } : null;
    }).catch((error: unknown) => {
      // A RPC confere todos os PGRs do GES (sem a RLS do ator) e o escopo do ator sobre eles.
      throw inventoryDeleteGuardError(error, RISK_IN_ISSUED_PGR_MESSAGE);
    }),
  );
}

export async function isRiskLinkedToPgr(
  orgId: string,
  pgrId: string,
  riskId: string,
): Promise<boolean> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({ id: risks.id })
      .from(risks)
      .innerJoin(
        pgrGes,
        and(
          eq(pgrGes.gesId, risks.gesId),
          eq(pgrGes.orgId, orgId),
          eq(pgrGes.pgrId, pgrId),
        ),
      )
      .where(and(eq(risks.orgId, orgId), eq(risks.id, riskId)))
      .limit(1);
    return Boolean(row);
  });
}

export type RiskDependents = {
  assessments: number;
  controlMeasures: number;
  activeActionPlans: number;
  pgrs: string[];
  issuedPgrs: string[];
  gesId: string;
};

export async function getRiskDependents(
  orgId: string,
  riskId: string,
  excludePgrId?: string,
): Promise<RiskDependents> {
  if (!z.guid().safeParse(riskId).success) throw new NotFoundError();
  return withOrg(orgId, async (tx) => {
    const [risk] = await tx
      .select({ id: risks.id, gesId: risks.gesId })
      .from(risks)
      .where(and(eq(risks.orgId, orgId), eq(risks.id, riskId), isNull(risks.deletedAt)))
      .limit(1);
    if (!risk) throw new NotFoundError();

    const [assessmentCount] = await tx
      .select({ total: count() })
      .from(riskAssessments)
      .where(and(eq(riskAssessments.orgId, orgId), eq(riskAssessments.riskId, riskId)));
    const [measureCount] = await tx
      .select({ total: count() })
      .from(controlMeasures)
      .where(and(eq(controlMeasures.orgId, orgId), eq(controlMeasures.riskId, riskId)));
    const [planCount] = await tx
      .select({ total: count() })
      .from(actionPlans)
      .where(activePlansWhere(orgId, riskPlanOrigins(tx, orgId, riskId)));

    const { issued, drafts } = await classifyGesPgrsTx(tx, orgId, risk.gesId);

    return {
      assessments: assessmentCount.total,
      controlMeasures: measureCount.total,
      activeActionPlans: planCount.total,
      pgrs: drafts.filter((ref) => ref.id !== excludePgrId).map(otherPgrLabel),
      issuedPgrs: issued.map(otherPgrLabel),
      gesId: risk.gesId,
    };
  });
}
