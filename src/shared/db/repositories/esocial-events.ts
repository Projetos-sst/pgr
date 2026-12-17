import "server-only";

import { and, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type {
  EsocialDashboard,
  EventListItem,
  ListFilters,
} from "@/shared/domains/esocial/events";
import {
  EVENT_TYPES,
  esocialEventStatusView,
  esocialReferenceKind,
  eventTypeDescription,
  toEventListItem,
} from "@/shared/domains/esocial/events";
import {
  ESOCIAL_SIMULATION_PROTOCOL_PREFIX,
  ESOCIAL_SIMULATION_RESPONSE,
} from "@/shared/domains/esocial/transmission";
import { generateToken } from "@/shared/domains/signatures/token";
import { assertEsocialSimulation } from "@/shared/server/esocial/transmission";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import {
  asoSignedDocuments,
  employees,
  esocialBatches,
  esocialEvents,
  healthExams,
  risks,
  type EsocialBatch,
  type EsocialEvent,
  type EsocialEventType,
} from "../schema";
import { withOrg } from "../with-org";
import { auditedTenantWrite } from "./audited-write";
import { assertS2220ExportableTx } from "./esocial-s2220";

const WRITE_EVENT = "esocial.write_rejected";
const countExpr = sql<number>`count(*)::int`;

/**
 * Funcionário do evento. O S-2220 gerado do ASO assinado (NOB-140) referencia o documento
 * assinado, não o funcionário: o nome vem do exame do documento. Os demais tipos de funcionário
 * referenciam o funcionário direto. Joins many-to-one (não multiplicam a linha); sem acesso a
 * Medicina na empresa, a RLS esconde o documento e o nome fica vazio.
 */
const signedAsoOfEvent = and(
  eq(esocialEvents.eventType, "S-2220"),
  eq(asoSignedDocuments.id, esocialEvents.referenceId),
  eq(asoSignedDocuments.orgId, esocialEvents.orgId),
);
const examOfSignedAso = and(
  eq(healthExams.id, asoSignedDocuments.healthExamId),
  eq(healthExams.orgId, asoSignedDocuments.orgId),
);
const employeeOfEvent = and(
  eq(
    employees.id,
    sql`coalesce(${healthExams.employeeId}, ${esocialEvents.referenceId})`,
  ),
  eq(employees.orgId, esocialEvents.orgId),
);

/** Lote do evento (many-to-one, escopado ao tenant): o protocolo decide o rótulo honesto. */
const batchOfEvent = and(
  eq(esocialBatches.id, esocialEvents.batchId),
  eq(esocialBatches.orgId, esocialEvents.orgId),
);

// ── Eventos ─────────────────────────────────────────────────────────────────

function statusFields(row: { status: string; protocolNumber: string | null }) {
  const view = esocialEventStatusView(row);
  return { statusLabel: view.label, statusTone: view.tone };
}

export type ListEventsParams = PageParams & ListFilters;

export async function listEvents(
  orgId: string,
  params: ListEventsParams = {},
): Promise<Paginated<EventListItem>> {
  const { limit, offset } = resolvePageParams(params);
  const filters: SQL[] = [eq(esocialEvents.orgId, orgId)];
  if (params.status) filters.push(eq(esocialEvents.status, params.status));
  if (params.eventType) filters.push(eq(esocialEvents.eventType, params.eventType));
  if (params.dateFrom)
    filters.push(gte(esocialEvents.createdAt, new Date(params.dateFrom)));
  if (params.dateTo) {
    // inclui o dia inteiro do dateTo
    filters.push(
      lte(esocialEvents.createdAt, new Date(`${params.dateTo}T23:59:59.999Z`)),
    );
  }
  const where = and(...filters);
  return withOrg(orgId, async (tx) => {
    // Ambos os JOINs são many-to-one (evento → 1 lote; reference_id → 1
    // funcionário), então NÃO multiplicam a linha do evento. O join de
    // funcionário é escopado ao tenant; o `reference_id` é polimórfico, então o
    // domínio decide se o nome se aplica ao tipo (S-2240 aponta para risco).
    const rows = await tx
      .select({
        id: esocialEvents.id,
        eventType: esocialEvents.eventType,
        status: esocialEvents.status,
        referenceId: esocialEvents.referenceId,
        batchId: esocialEvents.batchId,
        createdAt: esocialEvents.createdAt,
        employeeName: employees.fullName,
        sentAt: esocialBatches.sentAt,
        protocolNumber: esocialBatches.protocolNumber,
      })
      .from(esocialEvents)
      .leftJoin(asoSignedDocuments, signedAsoOfEvent)
      .leftJoin(healthExams, examOfSignedAso)
      .leftJoin(employees, employeeOfEvent)
      .leftJoin(esocialBatches, batchOfEvent)
      .where(where)
      .orderBy(desc(esocialEvents.createdAt))
      .limit(limit)
      .offset(offset);
    const [{ total }] = await tx
      .select({ total: countExpr })
      .from(esocialEvents)
      .where(where);
    return { rows: rows.map(toEventListItem), total };
  });
}

/**
 * Todos os eventos do tenant para o relatório consolidado (#83) — sem paginação,
 * org-scopado (`withOrg` + RLS). O isolamento do download vem daqui: nunca
 * retorna evento de outro escritório.
 */
export async function listEsocialEventsForReport(
  orgId: string,
): Promise<EventListItem[]> {
  return withOrg(orgId, async (tx) => {
    const rows = await tx
      .select({
        id: esocialEvents.id,
        eventType: esocialEvents.eventType,
        status: esocialEvents.status,
        referenceId: esocialEvents.referenceId,
        batchId: esocialEvents.batchId,
        createdAt: esocialEvents.createdAt,
        protocolNumber: esocialBatches.protocolNumber,
      })
      .from(esocialEvents)
      .leftJoin(esocialBatches, batchOfEvent)
      .where(eq(esocialEvents.orgId, orgId))
      .orderBy(desc(esocialEvents.createdAt));
    return rows.map(toEventListItem);
  });
}

/**
 * Painel do eSocial (#218) — KPIs, contagem por tipo e feed recente, TUDO
 * derivado de `esocial_events` por agregação (nenhuma coluna/КPI persistido).
 * Três queries escopadas por `withOrg` (+ RLS), sem N+1.
 */
export async function getEsocialDashboard(orgId: string): Promise<EsocialDashboard> {
  const scope = eq(esocialEvents.orgId, orgId);
  return withOrg(orgId, async (tx) => {
    const [agg] = await tx
      .select({
        total: countExpr,
        transmitted: sql<number>`count(*) filter (where ${esocialEvents.status} in ('sent','accepted'))::int`,
        pending: sql<number>`count(*) filter (where ${esocialEvents.status} in ('draft','pending'))::int`,
        failed: sql<number>`count(*) filter (where ${esocialEvents.status} in ('rejected','error'))::int`,
      })
      .from(esocialEvents)
      .where(scope);

    const typeRows = await tx
      .select({ eventType: esocialEvents.eventType, count: countExpr })
      .from(esocialEvents)
      .where(scope)
      .groupBy(esocialEvents.eventType);

    const recentRows = await tx
      .select({
        id: esocialEvents.id,
        eventType: esocialEvents.eventType,
        status: esocialEvents.status,
        createdAt: esocialEvents.createdAt,
        employeeName: employees.fullName,
        protocolNumber: esocialBatches.protocolNumber,
      })
      .from(esocialEvents)
      .leftJoin(asoSignedDocuments, signedAsoOfEvent)
      .leftJoin(healthExams, examOfSignedAso)
      .leftJoin(employees, employeeOfEvent)
      .leftJoin(esocialBatches, batchOfEvent)
      .where(scope)
      .orderBy(desc(esocialEvents.createdAt))
      .limit(6);

    const byTypeMap = new Map(typeRows.map((r) => [r.eventType, r.count]));
    return {
      total: agg?.total ?? 0,
      transmitted: agg?.transmitted ?? 0,
      pending: agg?.pending ?? 0,
      failed: agg?.failed ?? 0,
      // Revisão F12R: sem transmissão contratada não existe veredito do governo. Os `accepted`/
      // `rejected`/`error` gravados vêm do fluxo falso antigo ou da simulação local; um percentual
      // sobre eles seria fictício. `computeConformityPercent` volta a ser usado quando houver
      // transmissão real.
      conformityPercent: null,
      // Ordem canônica do catálogo (tipos sem evento aparecem com 0) — o mockup
      // mostra uma lista fixa; aqui a lista é a REAL do enum do sistema.
      byType: EVENT_TYPES.map((t) => ({
        eventType: t,
        description: eventTypeDescription(t),
        count: byTypeMap.get(t) ?? 0,
      })),
      recent: recentRows.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        description: eventTypeDescription(r.eventType),
        status: r.status,
        ...statusFields(r),
        employeeName:
          esocialReferenceKind(r.eventType) === "employee"
            ? (r.employeeName ?? null)
            : null,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });
}

/** Evento + protocolo do lote (`null` sem lote), para o rótulo honesto do detalhe. */
export type EsocialEventWithProtocol = EsocialEvent & { protocolNumber: string | null };

export async function getEvent(
  orgId: string,
  id: string,
): Promise<EsocialEventWithProtocol | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({ event: esocialEvents, protocolNumber: esocialBatches.protocolNumber })
      .from(esocialEvents)
      .leftJoin(esocialBatches, batchOfEvent)
      .where(and(eq(esocialEvents.orgId, orgId), eq(esocialEvents.id, id)))
      .limit(1);
    return row ? { ...row.event, protocolNumber: row.protocolNumber ?? null } : null;
  });
}

export async function createEvent(
  orgId: string,
  input: { eventType: EsocialEventType; payload: string; referenceId?: string | null },
): Promise<{ id: string }> {
  return auditedTenantWrite(orgId, WRITE_EVENT, () =>
    withOrg(orgId, async (tx) => {
      const [row] = await tx
        .insert(esocialEvents)
        .values({
          orgId,
          eventType: input.eventType,
          payload: input.payload,
          referenceId: input.referenceId ?? null,
          status: "pending",
        })
        .returning({ id: esocialEvents.id });
      return { id: row.id };
    }),
  );
}

// Origem para geração a partir de entidades existentes (no tenant).
export async function getEmployeeSource(
  orgId: string,
  employeeId: string,
): Promise<{
  cpf: string;
  fullName: string;
  birthDate: string | null;
  admissionDate: string | null;
} | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        cpf: employees.cpf,
        fullName: employees.fullName,
        birthDate: employees.birthDate,
        admissionDate: employees.admissionDate,
      })
      .from(employees)
      .where(and(eq(employees.orgId, orgId), eq(employees.id, employeeId)))
      .limit(1);
    return row ?? null;
  });
}

export async function getRiskSource(
  orgId: string,
  riskId: string,
): Promise<{
  noxiousAgentCode: string | null;
  measurementUnit: string | null;
  description: string;
} | null> {
  return withOrg(orgId, async (tx) => {
    const [row] = await tx
      .select({
        noxiousAgentCode: risks.noxiousAgentCode,
        measurementUnit: risks.measurementUnit,
        description: risks.description,
      })
      .from(risks)
      .where(and(eq(risks.orgId, orgId), eq(risks.id, riskId)))
      .limit(1);
    return row ?? null;
  });
}

// ── Lote de envio: sem transmissão real; fechado por padrão, simulação só local ──

export async function listBatches(orgId: string): Promise<EsocialBatch[]> {
  return withOrg(orgId, (tx) =>
    tx
      .select()
      .from(esocialBatches)
      .where(eq(esocialBatches.orgId, orgId))
      .orderBy(desc(esocialBatches.createdAt)),
  );
}

export type SendBatchResult = { batchId: string; protocolNumber: string; count: number };

/**
 * Não há transmissão real ao eSocial (revisão F9, P0): sem a simulação local ligada
 * (`assertEsocialSimulation`), recusa com `ESOCIAL_NOT_CONTRACTED` ANTES de ler ou gravar.
 * Na simulação, agrupa os eventos `pending` do tenant num lote com protocolo `SIMULADO-…` e os
 * marca `sent`, numa única transação. Ignora ids que não pertençam ao tenant ou que não estejam
 * `pending` (defesa contra ids forjados/cross-tenant). Retorna null se nenhum
 * evento elegível. S-2220 (NOB-110, auditoria C-08) só entra pela regra central da saída
 * (`assertS2220ExportableTx`: carimbo v2, ASO assinado visível e elegível com o exame travado,
 * carimbo recalculado igual); qualquer S-2220 recusado recusa o lote inteiro.
 */
export async function sendBatch(
  ctx: TenantContext,
  eventIds: string[],
): Promise<SendBatchResult | null> {
  assertEsocialSimulation();
  const orgId = ctx.tenantId;
  if (eventIds.length === 0) return null;
  return auditedTenantWrite(orgId, WRITE_EVENT, () =>
    withOrg(orgId, async (tx) => {
      await tx.execute(sql`select set_config('app.current_actor', ${ctx.userId}, true)`);
      const eligible = await tx
        .select({
          id: esocialEvents.id,
          eventType: esocialEvents.eventType,
          referenceId: esocialEvents.referenceId,
          inputStamp: esocialEvents.inputStamp,
        })
        .from(esocialEvents)
        .where(
          and(
            eq(esocialEvents.orgId, orgId),
            eq(esocialEvents.status, "pending"),
            inArray(esocialEvents.id, eventIds),
          ),
        );
      if (eligible.length === 0) return null;
      for (const event of eligible)
        if (event.eventType === "S-2220") await assertS2220ExportableTx(tx, ctx, event);
      const ids = eligible.map((e) => e.id);
      const protocolNumber = `${ESOCIAL_SIMULATION_PROTOCOL_PREFIX}${generateToken().slice(0, 16)}`;
      const now = new Date();
      const [batch] = await tx
        .insert(esocialBatches)
        .values({ orgId, protocolNumber, status: "sent", sentAt: now })
        .returning({ id: esocialBatches.id });
      await tx
        .update(esocialEvents)
        .set({ status: "sent", batchId: batch.id, updatedAt: now })
        .where(and(eq(esocialEvents.orgId, orgId), inArray(esocialEvents.id, ids)));
      return { batchId: batch.id, protocolNumber, count: ids.length };
    }),
  );
}

/**
 * Retorno do lote. Sem a simulação local ligada: `ESOCIAL_NOT_CONTRACTED`, nada é lido nem
 * gravado (nenhum governo foi consultado). Na simulação, marca os eventos `sent` do lote como
 * `accepted` com a resposta rotulada "Simulação local…" e o lote como `processed`. Numa
 * integração real, o status viria da resposta do governo por evento.
 */
export async function queryBatchReturn(
  orgId: string,
  batchId: string,
): Promise<{ updated: number } | null> {
  assertEsocialSimulation();
  return auditedTenantWrite(orgId, WRITE_EVENT, () =>
    withOrg(orgId, async (tx) => {
      const [batch] = await tx
        .select({ id: esocialBatches.id })
        .from(esocialBatches)
        .where(and(eq(esocialBatches.orgId, orgId), eq(esocialBatches.id, batchId)))
        .limit(1);
      if (!batch) return null;
      const now = new Date();
      const updated = await tx
        .update(esocialEvents)
        .set({
          status: "accepted",
          governmentResponse: ESOCIAL_SIMULATION_RESPONSE,
          updatedAt: now,
        })
        .where(
          and(
            eq(esocialEvents.orgId, orgId),
            eq(esocialEvents.batchId, batchId),
            eq(esocialEvents.status, "sent"),
          ),
        )
        .returning({ id: esocialEvents.id });
      await tx
        .update(esocialBatches)
        .set({
          status: "processed",
          responseReceivedAt: now,
          rawResponse: `${ESOCIAL_SIMULATION_RESPONSE} Lote marcado como processado: ${updated.length} evento(s).`,
          updatedAt: now,
        })
        .where(and(eq(esocialBatches.orgId, orgId), eq(esocialBatches.id, batchId)));
      return { updated: updated.length };
    }),
  );
}

/** Eventos com o XML para o relatório (a composição e a regra do S-2220 ficam no núcleo). */
export async function listEventsWithPayload(
  orgId: string,
  params: ListFilters = {},
): Promise<
  (Pick<EsocialEvent, "id" | "eventType" | "status" | "referenceId" | "payload"> & {
    protocolNumber: string | null;
  })[]
> {
  const filters: SQL[] = [eq(esocialEvents.orgId, orgId)];
  if (params.status) filters.push(eq(esocialEvents.status, params.status));
  if (params.eventType) filters.push(eq(esocialEvents.eventType, params.eventType));
  const where = and(...filters);
  return withOrg(orgId, async (tx) => {
    return tx
      .select({
        id: esocialEvents.id,
        eventType: esocialEvents.eventType,
        status: esocialEvents.status,
        referenceId: esocialEvents.referenceId,
        payload: esocialEvents.payload,
        protocolNumber: esocialBatches.protocolNumber,
      })
      .from(esocialEvents)
      .leftJoin(esocialBatches, batchOfEvent)
      .where(where)
      .orderBy(desc(esocialEvents.createdAt));
  });
}
