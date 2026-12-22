import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import {
  deriveAssessmentResult,
  immediateActionErrors,
  immediateActionSummary,
  normalizeImmediateAction,
  type RiskAssessmentListItem,
  type RiskAssessmentWriteValues,
  type RiskClassification,
} from "@/shared/domains/pgr/risk-assessment";
import { ReferenceNotFoundError } from "@/shared/errors/reference-not-found-error";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import { withOrg, type TenantTransaction } from "../with-org";
import { isNr09EligibleAgent, nr09IneligibleReason } from "@/shared/domains/pgr/nr09";
import type { RiskAgentType } from "@/shared/domains/pgr/risks";
import { ValidationError } from "@/shared/errors/validation-error";

import { riskAssessments, risks, type RiskAssessment } from "../schema/risks";
import { auditedTenantWrite } from "./audited-write";
import { getRiskMethodologyView } from "./risk-methodology";

export type ListRiskAssessmentsParams = PageParams;

function toColumns(values: RiskAssessmentWriteValues) {
  return {
    criterion: values.criterion,
    probability: values.probability,
    severity: values.severity,
    riskLevel: values.riskLevel,
    uncertaintyDegree: values.uncertaintyDegree,
    toleranceLimit: values.toleranceLimit ?? null,
    result: values.result,
    assessedAt: values.assessedAt,
    // NR-09 (#39) — `?? null` limpa o campo quando o usuário apaga na edição; a
    // conclusão gravada é a que ele confirmou, o servidor não deriva nem substitui.
    evaluationMethod: values.evaluationMethod ?? null,
    measuredValue: values.measuredValue ?? null,
    measuredUnit: values.measuredUnit ?? null,
    toleranceLimitValue: values.toleranceLimitValue ?? null,
    nr09Conclusion: values.nr09Conclusion ?? null,
    ...normalizeImmediateAction(values, values.result),
  };
}

function assertImmediateAction(values: RiskAssessmentWriteValues): void {
  const errors = immediateActionErrors(values, values.result);
  if (Object.keys(errors).length === 0) return;
  throw new ValidationError(immediateActionSummary(values.result), errors);
}

/** Ordena o histórico: mais recente por data de avaliação, desempate por criação. */
const ORDER = [
  desc(riskAssessments.assessedAt),
  desc(riskAssessments.createdAt),
] as const;

/** Garante que o risco existe DENTRO do tenant (senão FK_NOT_FOUND). */
async function assertRiskInTenant(
  tx: TenantTransaction,
  orgId: string,
  riskId: string,
): Promise<RiskAgentType> {
  const [row] = await tx
    .select({ id: risks.id, agentType: risks.agentType })
    .from(risks)
    .where(and(eq(risks.orgId, orgId), eq(risks.id, riskId)))
    .limit(1);
  if (!row) throw new ReferenceNotFoundError("risk");
  return row.agentType;
}

/** A avaliação traz bloco NR-09? (qualquer um dos campos quantitativos preenchido) */
function hasNr09Fields(values: RiskAssessmentWriteValues): boolean {
  return Boolean(
    values.evaluationMethod ||
    values.measuredValue ||
    values.measuredUnit ||
    values.toleranceLimitValue ||
    values.nr09Conclusion,
  );
}

/**
 * Elegibilidade NR-09 (#39): a norma cobre agentes físicos, químicos e biológicos. A
 * regra vive no SERVIDOR — a tela apenas esconde o bloco; quem chamar a API direto
 * recebe `VALIDATION`.
 */
function assertNr09Eligible(
  agentType: RiskAgentType,
  values: RiskAssessmentWriteValues,
): void {
  if (!hasNr09Fields(values)) return;
  if (isNr09EligibleAgent(agentType)) return;
  throw new ValidationError(nr09IneligibleReason(agentType));
}

export async function listRiskAssessments(
  orgId: string,
  riskId: string,
  params: ListRiskAssessmentsParams = {},
): Promise<Paginated<RiskAssessmentListItem>> {
  const { limit, offset } = resolvePageParams(params);
  return withOrg(orgId, async (tx) => {
    await assertRiskInTenant(tx, orgId, riskId);
    const where = and(
      eq(riskAssessments.orgId, orgId),
      eq(riskAssessments.riskId, riskId),
    );
    const rows = await tx
      .select({
        id: riskAssessments.id,
        criterion: riskAssessments.criterion,
        probability: riskAssessments.probability,
        severity: riskAssessments.severity,
        riskLevel: riskAssessments.riskLevel,
        uncertaintyDegree: riskAssessments.uncertaintyDegree,
        toleranceLimit: riskAssessments.toleranceLimit,
        result: riskAssessments.result,
        assessedAt: riskAssessments.assessedAt,
        createdAt: riskAssessments.createdAt,
        evaluationMethod: riskAssessments.evaluationMethod,
        measuredValue: riskAssessments.measuredValue,
        measuredUnit: riskAssessments.measuredUnit,
        toleranceLimitValue: riskAssessments.toleranceLimitValue,
        nr09Conclusion: riskAssessments.nr09Conclusion,
        activityInProgress: riskAssessments.activityInProgress,
        immediateAction: riskAssessments.immediateAction,
        immediateActionDescription: riskAssessments.immediateActionDescription,
        pendingValidation: riskAssessments.pendingValidation,
        validatedAt: riskAssessments.validatedAt,
      })
      .from(riskAssessments)
      .where(where)
      .orderBy(...ORDER)
      .limit(limit)
      .offset(offset);
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(riskAssessments)
      .where(where);
    return {
      rows: rows.map((r) => ({
        ...r,
        result: (r.result as RiskClassification | null) ?? null,
      })),
      total,
    };
  });
}

export async function getRiskAssessmentById(
  orgId: string,
  id: string,
): Promise<RiskAssessment | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select()
      .from(riskAssessments)
      .where(and(eq(riskAssessments.orgId, orgId), eq(riskAssessments.id, id)))
      .limit(1);
    return row ?? null;
  });
}

export async function getCurrentRiskAssessment(
  orgId: string,
  riskId: string,
): Promise<RiskAssessment | null> {
  return withOrg(orgId, async (tx) => {
    await assertRiskInTenant(tx, orgId, riskId);
    const [row] = await tx
      .select()
      .from(riskAssessments)
      .where(
        and(
          eq(riskAssessments.orgId, orgId),
          eq(riskAssessments.riskId, riskId),
          eq(riskAssessments.pendingValidation, false),
        ),
      )
      .orderBy(...ORDER)
      .limit(1);
    return row ?? null;
  });
}

export async function getPendingOnlyAssessmentRiskIdsTx(
  tx: TenantTransaction,
  orgId: string,
  riskIds: string[],
): Promise<Set<string>> {
  if (riskIds.length === 0) return new Set();
  const rows = await tx
    .select({
      riskId: riskAssessments.riskId,
      pending: sql<number>`count(*) filter (where ${riskAssessments.pendingValidation})::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(riskAssessments)
    .where(
      and(eq(riskAssessments.orgId, orgId), inArray(riskAssessments.riskId, riskIds)),
    )
    .groupBy(riskAssessments.riskId);
  return new Set(
    rows
      .filter((row) => row.pending > 0 && row.pending === row.total)
      .map((row) => row.riskId),
  );
}

export async function confirmRiskAssessment(
  orgId: string,
  id: string,
  actorUserId: string,
): Promise<RiskAssessment | null> {
  return auditedTenantWrite(orgId, "risk_assessments.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const [current] = await tx
        .select()
        .from(riskAssessments)
        .where(and(eq(riskAssessments.orgId, orgId), eq(riskAssessments.id, id)))
        .limit(1);
      if (!current?.pendingValidation) return current ?? null;
      const { classificationBands } = await getRiskMethodologyView(orgId, tx);
      const derived = deriveAssessmentResult(current, classificationBands);
      const errors = immediateActionErrors(current, derived.result);
      if (Object.keys(errors).length > 0) {
        throw new ValidationError(immediateActionSummary(derived.result), errors);
      }
      const [updated] = await tx
        .update(riskAssessments)
        .set({
          ...derived,
          pendingValidation: false,
          validatedAt: new Date(),
          validatedBy: actorUserId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(riskAssessments.orgId, orgId),
            eq(riskAssessments.id, id),
            eq(riskAssessments.pendingValidation, true),
          ),
        )
        .returning();
      return updated ?? current;
    }),
  );
}

export async function createRiskAssessment(
  orgId: string,
  riskId: string,
  values: RiskAssessmentWriteValues,
): Promise<RiskAssessment> {
  return auditedTenantWrite(orgId, "risk_assessments.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const agentType = await assertRiskInTenant(tx, orgId, riskId);
      assertNr09Eligible(agentType, values);
      assertImmediateAction(values);
      const [row] = await tx
        .insert(riskAssessments)
        .values({ orgId, riskId, ...toColumns(values) })
        .returning();
      return row;
    }),
  );
}

export async function updateRiskAssessment(
  orgId: string,
  id: string,
  values: RiskAssessmentWriteValues,
): Promise<RiskAssessment | null> {
  return auditedTenantWrite(orgId, "risk_assessments.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      assertImmediateAction(values);
      if (hasNr09Fields(values)) {
        const [current] = await tx
          .select({ agentType: risks.agentType })
          .from(riskAssessments)
          .innerJoin(risks, eq(risks.id, riskAssessments.riskId))
          .where(and(eq(riskAssessments.orgId, orgId), eq(riskAssessments.id, id)))
          .limit(1);
        if (current) assertNr09Eligible(current.agentType, values);
      }
      const [row] = await tx
        .update(riskAssessments)
        .set({ ...toColumns(values), updatedAt: new Date() })
        .where(and(eq(riskAssessments.orgId, orgId), eq(riskAssessments.id, id)))
        .returning();
      return row ?? null;
    }),
  );
}

export async function deleteRiskAssessment(orgId: string, id: string): Promise<boolean> {
  return auditedTenantWrite(orgId, "risk_assessments.write_rejected", () =>
    withOrg(orgId, async (tx) => {
      const rows = await tx
        .delete(riskAssessments)
        .where(and(eq(riskAssessments.orgId, orgId), eq(riskAssessments.id, id)))
        .returning({ id: riskAssessments.id });
      return rows.length > 0;
    }),
  );
}
