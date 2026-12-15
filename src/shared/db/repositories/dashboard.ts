import "server-only";

import {
  and,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PgTransaction } from "drizzle-orm/pg-core";

import { todayInSaoPaulo } from "@/shared/dates";

import {
  accidents,
  companies,
  companyModules,
  controlMeasures,
  employees,
  epiCatalog,
  epiDeliveries,
  epiDeliveryItems,
  epiStock,
  ges,
  memberAccessScopes,
  orgMemberships,
  pcmsoSignedDocuments,
  pgr,
  risks,
  serviceOrders,
  workUnits,
} from "../schema";
import { withOrg } from "../with-org";
import { readFactGroup } from "./fact-group";
import { getTrainingDueSummary } from "./training-compliance";
import {
  fillActionPlansByLevel,
  fillRisksByAgentType,
  type DashboardKpis,
  type DashboardSummary,
} from "@/shared/domains/platform/dashboard";
import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import type {
  OnboardingFactGroup,
  OnboardingFacts,
} from "@/shared/domains/platform/onboarding";
import { EPI_CA_DUE_WINDOW_DAYS } from "@/shared/domains/pgr/epi-relation";

const countExpr = sql<number>`count(*)::int`;

// Janela de "a vencer" do CA de EPI. A constante passou a viver no domínio
// (`domains/pgr/epi-relation.ts`, #48) para que o KPI do dashboard e a relação de
// EPIs do PGR não usem prazos diferentes para a mesma pergunta.

/** "Hoje + N dias" (`YYYY-MM-DD`) — mesmo cálculo do `addDays` privado de `domains/pgr/trainings.ts`. */
function addDaysIso(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = PgTransaction<any, any, any>;

async function computeCoreKpis(tx: Tx, orgId: string): Promise<DashboardKpis> {
  const [[companyRow], [employeeRow], [workUnitRow], [gesRow], [riskRow], [pgrRow]] =
    await Promise.all([
      tx.select({ n: countExpr }).from(companies).where(eq(companies.orgId, orgId)),
      tx.select({ n: countExpr }).from(employees).where(eq(employees.orgId, orgId)),
      tx.select({ n: countExpr }).from(workUnits).where(eq(workUnits.orgId, orgId)),
      tx.select({ n: countExpr }).from(ges).where(eq(ges.orgId, orgId)),
      tx.select({ n: countExpr }).from(risks).where(eq(risks.orgId, orgId)),
      tx.select({ n: countExpr }).from(pgr).where(eq(pgr.orgId, orgId)),
    ]);

  return {
    companies: companyRow?.n ?? 0,
    employees: employeeRow?.n ?? 0,
    workUnits: workUnitRow?.n ?? 0,
    ges: gesRow?.n ?? 0,
    risks: riskRow?.n ?? 0,
    pgrs: pgrRow?.n ?? 0,
  };
}

/**
 * Fatos da Trilha de Sucesso — recorte Escritório (`/getting-started`, `/welcome` e o
 * badge do header). Só `count(*)` simples, sem as agregações do dashboard, porque roda em
 * toda navegação autenticada. Uma única transação `withOrg` (tenant da sessão + ator, que
 * aciona as policies `*_actor_scope`); cada grupo de fatos num savepoint próprio.
 *
 * F8 · P4: grupos `documents` (PGR publicado; PCMSO assinado vigente, isto é, não
 * substituído) e `team` (membros do escritório) alimentam o recorte Escritório e o badge.
 *
 * `memberUserId`: quando informado (colaborador), lê também as áreas de escopo do próprio
 * membro (grupo `access`); o administrador nunca é restrito e não precisa dessa leitura.
 */
export async function getOnboardingFacts(
  orgId: string,
  memberUserId?: string,
): Promise<OnboardingFacts & { scopeAreas: AccessArea[] | null }> {
  return withOrg(orgId, async (tx) => {
    const t = tx as Tx;
    const failed: OnboardingFactGroup[] = [];
    const count = (rows: { n: number }[]) => rows[0]?.n ?? 0;

    const registry = await readFactGroup(t, "registry", (sp) =>
      computeCoreKpis(sp, orgId),
    );
    const services = await readFactGroup(t, "services", async (sp) => {
      const [row] = await sp
        .select({
          enabled: countExpr,
          pgr: sql<number>`(count(*) filter (where ${companyModules.module} = 'pgr'))::int`,
        })
        .from(companyModules)
        .where(and(eq(companyModules.orgId, orgId), eq(companyModules.enabled, true)));
      return { enabledServices: row?.enabled ?? 0, pgrEnabledCompanies: row?.pgr ?? 0 };
    });
    const modules = await readFactGroup(t, "modules", async (sp) => {
      const [catalog, orders] = await Promise.all([
        sp.select({ n: countExpr }).from(epiCatalog).where(eq(epiCatalog.orgId, orgId)),
        sp
          .select({ n: countExpr })
          .from(serviceOrders)
          .where(eq(serviceOrders.orgId, orgId)),
      ]);
      return { epiCatalogItems: count(catalog), serviceOrders: count(orders) };
    });
    const documents = await readFactGroup(t, "documents", async (sp) => {
      const replacement = alias(pcmsoSignedDocuments, "replacement");
      const [published, pcmso] = await Promise.all([
        sp
          .select({ n: countExpr })
          .from(pgr)
          .where(and(eq(pgr.orgId, orgId), isNotNull(pgr.publishedAt))),
        sp
          .select({ n: countExpr })
          .from(pcmsoSignedDocuments)
          .where(
            and(
              eq(pcmsoSignedDocuments.orgId, orgId),
              notExists(
                sp
                  .select({ one: sql`1` })
                  .from(replacement)
                  .where(
                    and(
                      eq(replacement.orgId, pcmsoSignedDocuments.orgId),
                      eq(replacement.replacesId, pcmsoSignedDocuments.id),
                    ),
                  ),
              ),
            ),
          ),
      ]);
      return { publishedPgrs: count(published), currentSignedPcmsos: count(pcmso) };
    });
    const team = await readFactGroup(t, "team", async (sp) => {
      const rows = await sp
        .select({ n: countExpr })
        .from(orgMemberships)
        .where(eq(orgMemberships.orgId, orgId));
      return { members: count(rows) };
    });
    const access = memberUserId
      ? await readFactGroup(t, "access", async (sp) =>
          sp
            .selectDistinct({ area: memberAccessScopes.area })
            .from(memberAccessScopes)
            .where(
              and(
                eq(memberAccessScopes.orgId, orgId),
                eq(memberAccessScopes.userId, memberUserId),
              ),
            ),
        )
      : null;

    if (!registry.ok) failed.push("registry");
    if (!services.ok) failed.push("services");
    if (!modules.ok) failed.push("modules");
    if (!documents.ok) failed.push("documents");
    if (!team.ok) failed.push("team");
    if (access && !access.ok) failed.push("access");

    return {
      counts: {
        ...(registry.ok ? registry.value : {}),
        ...(services.ok ? services.value : {}),
        ...(modules.ok ? modules.value : {}),
        ...(documents.ok ? documents.value : {}),
        ...(team.ok ? team.value : {}),
      },
      failed,
      scopeAreas: access?.ok ? access.value.map((row) => row.area) : null,
    };
  });
}

/**
 * Read-model do dashboard: agregações escopadas ao tenant (todas as queries
 * filtram `org_id` explicitamente, além do backstop RLS via `withOrg`).
 */
export async function getDashboardSummary(orgId: string): Promise<DashboardSummary> {
  const today = todayInSaoPaulo();

  const summary = await withOrg(orgId, async (tx) => {
    const kpis = await computeCoreKpis(tx as Tx, orgId);

    const employeeStatusRows = await tx
      .select({ status: employees.status, count: countExpr })
      .from(employees)
      .where(eq(employees.orgId, orgId))
      .groupBy(employees.status);
    const activeEmployees =
      employeeStatusRows.find((r) => r.status === "active")?.count ?? 0;

    const risksByAgent = await tx
      .select({ key: risks.agentType, count: countExpr })
      .from(risks)
      .where(eq(risks.orgId, orgId))
      .groupBy(risks.agentType);

    const plansByLevel = await tx
      .select({ key: controlMeasures.controlLevel, count: countExpr })
      .from(controlMeasures)
      .where(and(eq(controlMeasures.orgId, orgId), eq(controlMeasures.applicable, true)))
      .groupBy(controlMeasures.controlLevel);

    const soRows = await tx
      .select({ status: serviceOrders.status, count: countExpr })
      .from(serviceOrders)
      .where(eq(serviceOrders.orgId, orgId))
      .groupBy(serviceOrders.status);

    const accidentRows = await tx
      .select({ status: accidents.status, count: countExpr })
      .from(accidents)
      .where(eq(accidents.orgId, orgId))
      .groupBy(accidents.status);

    const soMap = new Map(soRows.map((r) => [r.status, r.count]));
    const signedSO = soMap.get("completed") ?? 0;
    const pendingSO = (soMap.get("open") ?? 0) + (soMap.get("in_progress") ?? 0);
    const refusedSO = soMap.get("cancelled") ?? 0;
    const totalSO = signedSO + pendingSO + refusedSO;

    const accMap = new Map(accidentRows.map((r) => [r.status, r.count]));
    const openAcc = accMap.get("registered") ?? 0;
    const analysisAcc =
      (accMap.get("awaiting_planning") ?? 0) + (accMap.get("awaiting_completion") ?? 0);
    const resolvedAcc = accMap.get("completed") ?? 0;
    const archivedAcc = accMap.get("cancelled") ?? 0;
    const totalAcc = openAcc + analysisAcc + resolvedAcc + archivedAcc;

    const [{ n: pgrsExpired }] = await tx
      .select({ n: countExpr })
      .from(pgr)
      .where(and(eq(pgr.orgId, orgId), lt(pgr.validUntil, today)));

    const [{ n: controlsOverdue }] = await tx
      .select({ n: countExpr })
      .from(controlMeasures)
      .where(
        and(
          eq(controlMeasures.orgId, orgId),
          eq(controlMeasures.applicable, true),
          lt(controlMeasures.actionDeadline, today),
        ),
      );

    const [{ n: episLowStock }] = await tx
      .select({ n: countExpr })
      .from(epiStock)
      .where(and(eq(epiStock.orgId, orgId), lt(epiStock.balance, epiStock.minQuantity)));

    const [{ n: episPendingReturn }] = await tx
      .select({ n: countExpr })
      .from(epiDeliveryItems)
      .innerJoin(
        epiDeliveries,
        and(
          eq(epiDeliveries.id, epiDeliveryItems.deliveryId),
          eq(epiDeliveries.orgId, orgId),
        ),
      )
      .where(
        and(
          eq(epiDeliveryItems.orgId, orgId),
          isNull(epiDeliveryItems.returnedAt),
          ne(epiDeliveries.signatureStatus, "pending"),
        ),
      );

    // CA de EPI vencido/a vencer (#34, espelha getTrainingDueSummary): só itens
    // com saldo em uso (`balance > 0`, mesma lógica de `episLowStock`); sem
    // validade cadastrada (`caValidUntil` nulo) não entra em nenhuma contagem.
    const [{ n: episCaExpired }] = await tx
      .select({ n: countExpr })
      .from(epiStock)
      .innerJoin(
        epiCatalog,
        and(eq(epiCatalog.id, epiStock.catalogId), eq(epiCatalog.orgId, orgId)),
      )
      .where(
        and(
          eq(epiStock.orgId, orgId),
          gt(epiStock.balance, 0),
          lt(epiCatalog.caValidUntil, today),
        ),
      );

    const [{ n: episCaDueSoon }] = await tx
      .select({ n: countExpr })
      .from(epiStock)
      .innerJoin(
        epiCatalog,
        and(eq(epiCatalog.id, epiStock.catalogId), eq(epiCatalog.orgId, orgId)),
      )
      .where(
        and(
          eq(epiStock.orgId, orgId),
          gt(epiStock.balance, 0),
          gte(epiCatalog.caValidUntil, today),
          lte(epiCatalog.caValidUntil, addDaysIso(today, EPI_CA_DUE_WINDOW_DAYS)),
        ),
      );

    return {
      kpis,
      employeesBreakdown: {
        active: activeEmployees,
        inactive: Math.max(kpis.employees - activeEmployees, 0),
      },
      risksByAgentType: fillRisksByAgentType(risksByAgent),
      actionPlansByLevel: fillActionPlansByLevel(plansByLevel),
      pending: {
        pgrsExpired,
        controlsOverdue,
        episLowStock,
        episPendingReturn,
        episCaExpired,
        episCaDueSoon,
      },
      serviceOrdersSummary: {
        signed: signedSO,
        pending: pendingSO,
        refused: refusedSO,
        total: totalSO,
      },
      accidentsSummary: {
        open: openAcc,
        inAnalysis: analysisAcc,
        resolved: resolvedAcc,
        archived: archivedAcc,
        total: totalAcc,
      },
    };
  });

  // Vencimentos de treinamento reutilizam a lógica de janela já existente.
  const training = await getTrainingDueSummary(orgId);

  return {
    ...summary,
    pending: {
      ...summary.pending,
      trainingsExpired: training.expired,
      trainingsDueSoon: training.dueSoon,
    },
  };
}
