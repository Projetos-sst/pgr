import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import type { GesRiskContext, KnownRisk } from "@/shared/domains/pgr/ai-risk-suggestion";

import { withOrg } from "../with-org";
import { ges } from "../schema/ges";
import { gesJobRoles } from "../schema/ges-job-roles";
import { jobRoles } from "../schema/job-roles";
import { aiUsageEvents } from "../schema/ai-usage-events";
import { risks } from "../schema/risks";
import { assertCompanyModuleTx } from "./company-modules";

/**
 * Contexto **não-PII** do GES para alimentar o prompt: campos descritivos do GES +
 * títulos das funções expostas (com nº de trabalhadores). Escopado por `withOrg`;
 * GES de outra org é invisível pela RLS → retorna `null` (barreira de isolamento
 * antes de qualquer chamada ao LLM). Nunca lê `employees`.
 */
export async function fetchGesRiskContext(
  orgId: string,
  gesId: string,
): Promise<GesRiskContext | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        name: ges.name,
        processDescription: ges.processDescription,
        constructionType: ges.constructionType,
        ceilingHeight: ges.ceilingHeight,
        floor: ges.floor,
        roof: ges.roof,
        lighting: ges.lighting,
        ventilation: ges.ventilation,
        otherCharacteristics: ges.otherCharacteristics,
        companyId: ges.companyId,
        informed: ges.exposedWorkersInformed,
      })
      .from(ges)
      .where(and(eq(ges.orgId, orgId), eq(ges.id, gesId)))
      .limit(1);
    if (!row) return null;
    await assertCompanyModuleTx(tx, orgId, row.companyId, "pgr");

    const roles = await tx
      .select({ title: jobRoles.title, workerCount: gesJobRoles.workerCount })
      .from(gesJobRoles)
      .innerJoin(
        jobRoles,
        and(eq(jobRoles.id, gesJobRoles.jobRoleId), eq(jobRoles.orgId, orgId)),
      )
      .where(and(eq(gesJobRoles.orgId, orgId), eq(gesJobRoles.gesId, gesId)));

    const { companyId: _companyId, informed, ...fields } = row;
    return {
      ...fields,
      roles,
      ...(informed === null ? {} : { exposedWorkersInformed: informed }),
    };
  });
}

export async function fetchGesKnownRisks(
  orgId: string,
  gesId: string,
): Promise<KnownRisk[]> {
  return withOrg(orgId, async (tx) => {
    const [parent] = await tx
      .select({ companyId: ges.companyId })
      .from(ges)
      .where(and(eq(ges.orgId, orgId), eq(ges.id, gesId)))
      .limit(1);
    if (!parent) return [];
    await assertCompanyModuleTx(tx, orgId, parent.companyId, "pgr");
    return tx
      .select({
        agentType: risks.agentType,
        hazard: risks.hazard,
        description: risks.description,
      })
      .from(risks)
      .where(and(eq(risks.orgId, orgId), eq(risks.gesId, gesId)))
      .orderBy(asc(risks.createdAt), asc(risks.id));
  });
}

/** Conta os usos de IA (`kind`) da organização no mês corrente — base da cota. */
export async function countAiUsageInCurrentMonth(
  orgId: string,
  kind: string,
): Promise<number> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(aiUsageEvents)
      .where(
        and(
          eq(aiUsageEvents.orgId, orgId),
          eq(aiUsageEvents.kind, kind),
          sql`${aiUsageEvents.createdAt} >= date_trunc('month', now())`,
        ),
      );
    return row.total;
  });
}

/** Registra um uso de IA (append-only) para efeito de cota. */
export async function recordAiUsage(orgId: string, kind: string): Promise<void> {
  await withOrg(orgId, async (tx) => {
    await tx.insert(aiUsageEvents).values({ orgId, kind });
  });
}
