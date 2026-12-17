import "server-only";

import { and, eq, sql, type SQL } from "drizzle-orm";

import { todayInSaoPaulo } from "@/shared/dates";
import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import type { PendingItemGroups } from "@/shared/domains/platform/pending-items";
import {
  PENDING_CA_DUE_WINDOW_DAYS,
  PENDING_DUE_WINDOW_DAYS,
  type PendingCounts,
  type PendingProviderKey,
} from "@/shared/domains/platform/pending-providers";

import { memberAccessScopes } from "../schema";
import { withOrg } from "../with-org";
import { orgRiskChangePendingsTx } from "./employee-assignment-changes";
import { readFactGroup, type FactRead, type FactTx } from "./fact-group";
import { orgPendingCatNoticesTx } from "./medical-cat-notices";
import { orgOpenCommunicationsTx } from "./medical-pgr-communications";
import { orgPendingCustodyTransfersTx } from "./medical-record-custody";
import { orgImmunizationPendenciesTx } from "./occupational-immunization";

const CAP = 5;
const OPERATION = "platform.pending.providers";

/** "Hoje + N dias" (`YYYY-MM-DD`), mesmo cálculo de `repositories/dashboard.ts`. */
function addDaysIso(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Parâmetros de toda leitura: tenant e usuário da SESSÃO, nunca de input. */
export type PendingQueryParams = {
  orgId: string;
  userId: string;
  today: string;
  dueLimit: string;
  caDueLimit: string;
};

/**
 * Consulta de um provedor: uma linha por pendência, com a coluna booleana `overdue`. A página
 * conta (`count(*)` + `filter (where overdue)`); o sino só pergunta `exists`. Tudo dentro da
 * transação `withOrg` (tenant + ator), então as policies `*_actor_scope` e `*_module_access`
 * valem: o colaborador com escopo só conta as empresas e obras dele. Nenhuma coluna de nome.
 */
type PendingRowsQuery = (p: PendingQueryParams) => SQL;

/**
 * PGR vigente de cada empresa e obra: o publicado por ÚLTIMO (`published_at`, D-1); rascunho não
 * vale. Sem validade informada, o vigente não entra na contagem (não há prazo a afirmar).
 */
const latestPublishedPgr = (p: PendingQueryParams) => sql`
  select distinct on (pg.company_id, pg.work_unit_id)
    pg.id, pg.company_id, pg.valid_until
  from public.pgr pg
  where pg.org_id = ${p.orgId} and pg.published_at is not null
  order by pg.company_id, pg.work_unit_id, pg.published_at desc,
    pg.valid_until desc nulls last, pg.id desc
`;

/** Última solicitação de assinatura do alvo aberta e dentro do prazo (mesma regra da OS/Trilha). */
const lastRequestPending = (
  p: PendingQueryParams,
  targetType: "pgr" | "service_order",
  targetId: SQL,
) => sql`
  exists (
    select 1 from (
      select sr.status, sr.expires_at from public.signature_requests sr
      where sr.org_id = ${p.orgId} and sr.target_type = ${targetType}
        and sr.target_id = ${targetId}
      order by sr.created_at desc, sr.id desc limit 1
    ) last_sr
    where last_sr.status = 'pending' and last_sr.expires_at > now()
  )
`;

/**
 * Mapa chave → consulta. O tipo `Record<PendingProviderKey, …>` obriga cada provedor do registro
 * a ter a sua consulta (a M4 acrescenta as da Medicina aqui ou num repositório próprio).
 */
export const PENDING_ROW_QUERIES: Record<PendingProviderKey, PendingRowsQuery> = {
  // Revisão designada a MIM (ctx.userId): designação em vigor (a última `assigned` do PGR), sem
  // revogação nem parecer sobre ela. Espelha `reduceApprovalReview`; parecer desatualizado por
  // nova versão do documento (`stale`) exige o snapshot do PGR e não entra nesta contagem.
  pgr_reviews_assigned: (p) => sql`
    select false as overdue from public.pgr_document_approvals a
    where a.org_id = ${p.orgId} and a.kind = 'assigned' and a.reviewer_user_id = ${p.userId}
      and exists (
        select 1 from public.pgr_document_approvals r
        where r.org_id = a.org_id and r.pgr_id = a.pgr_id and r.kind = 'required'
      )
      and not exists (
        select 1 from public.pgr_document_approvals n
        where n.org_id = a.org_id and n.pgr_id = a.pgr_id and n.kind = 'assigned'
          and n.seq > a.seq
      )
      and not exists (
        select 1 from public.pgr_document_approvals d
        where d.org_id = a.org_id and d.pgr_id = a.pgr_id and d.assignment_id = a.id
          and d.kind in ('revoked', 'approved', 'rejected')
      )
  `,
  companies_without_service: (p) => sql`
    select false as overdue from public.companies c
    where c.org_id = ${p.orgId} and c.status <> 'inactive'
      and not exists (
        select 1 from public.company_modules cm
        where cm.org_id = c.org_id and cm.company_id = c.id and cm.enabled = true
      )
  `,
  pgr_validity: (p) => sql`
    select (lp.valid_until < ${p.today}) as overdue
    from (${latestPublishedPgr(p)}) lp
    where lp.valid_until <= ${p.dueLimit}
  `,
  controls_overdue: (p) => sql`
    select true as overdue from public.control_measures cm
    join public.risks r on r.id = cm.risk_id and r.org_id = ${p.orgId}
    where cm.org_id = ${p.orgId} and cm.applicable = true
      and cm.action_deadline < ${p.today}
  `,
  // Último registro por (funcionário, treinamento), como a tela de vencimentos; `single`
  // (sem validade) fica de fora. O join com funcionários aplica o escopo do colaborador.
  trainings_validity: (p) => sql`
    select (lt.valid_until < ${p.today}) as overdue
    from (
      select distinct on (tr.employee_id, tr.training_id)
        tr.employee_id, tr.training_id, tr.valid_until
      from public.training_records tr
      where tr.org_id = ${p.orgId}
      order by tr.employee_id, tr.training_id, tr.completed_at desc, tr.created_at desc
    ) lt
    join public.employees e on e.id = lt.employee_id and e.org_id = ${p.orgId}
    join public.training_catalog tc on tc.id = lt.training_id and tc.org_id = ${p.orgId}
    where lt.valid_until is not null and lt.valid_until <= ${p.dueLimit}
  `,
  epi_low_stock: (p) => sql`
    select false as overdue from public.epi_stock s
    join public.epi_catalog c on c.id = s.catalog_id and c.org_id = ${p.orgId}
    where s.org_id = ${p.orgId} and s.balance < s.min_quantity
  `,
  epi_ca_validity: (p) => sql`
    select (c.ca_valid_until < ${p.today}) as overdue from public.epi_stock s
    join public.epi_catalog c on c.id = s.catalog_id and c.org_id = ${p.orgId}
    where s.org_id = ${p.orgId} and s.balance > 0
      and c.ca_valid_until <= ${p.caDueLimit}
  `,
  pgr_signatures_pending: (p) => sql`
    select false as overdue from public.pgr pg
    where pg.org_id = ${p.orgId} and ${lastRequestPending(p, "pgr", sql`pg.id`)}
  `,
  service_order_signatures_pending: (p) => sql`
    select false as overdue from public.service_orders so
    where so.org_id = ${p.orgId} and so.status <> 'cancelled'
      and ${lastRequestPending(p, "service_order", sql`so.id`)}
  `,
};

/** Há linha vencida? Há linha não vencida? (o sino separa vencido × a vencer sem contar). */
export type PendingExistence = { overdue: boolean; notOverdue: boolean };

/** Leituras das Pendências dentro de UMA transação `withOrg` (pool `max:1`: sempre em série). */
export type PendingReader = {
  /** Áreas do escopo do próprio colaborador (savepoint próprio). */
  scopeAreas(): Promise<FactRead<AccessArea[]>>;
  /** Contagem de um provedor num savepoint: a falha dele não derruba os outros. */
  counts(key: PendingProviderKey): Promise<FactRead<PendingCounts>>;
  /** Leitura mínima do sino: um único comando `select exists(…), exists(…)`. Lança em falha. */
  existence(
    keys: readonly PendingProviderKey[],
  ): Promise<Map<PendingProviderKey, PendingExistence>>;
  /** Grupos legados da REST (top 5). Lança em falha (como antes): nunca devolve lista vazia falsa. */
  legacyGroups(): Promise<PendingItemGroups>;
};

function pendingParams(orgId: string, userId: string): PendingQueryParams {
  const today = todayInSaoPaulo();
  return {
    orgId,
    userId,
    today,
    dueLimit: addDaysIso(today, PENDING_DUE_WINDOW_DAYS),
    caDueLimit: addDaysIso(today, PENDING_CA_DUE_WINDOW_DAYS),
  };
}

function reader(tx: FactTx, p: PendingQueryParams): PendingReader {
  return {
    scopeAreas: () =>
      readFactGroup(
        tx,
        "access",
        async (sp) => {
          const rows = await sp
            .selectDistinct({ area: memberAccessScopes.area })
            .from(memberAccessScopes)
            .where(
              and(
                eq(memberAccessScopes.orgId, p.orgId),
                eq(memberAccessScopes.userId, p.userId),
              ),
            );
          return rows.map((row) => row.area);
        },
        OPERATION,
      ),

    counts: (key) =>
      readFactGroup(
        tx,
        key,
        async (sp) => {
          const rows = (await sp.execute(sql`
            select count(*)::int as "count",
              (count(*) filter (where t.overdue))::int as "overdue"
            from (${PENDING_ROW_QUERIES[key](p)}) t
          `)) as unknown as PendingCounts[];
          return { count: rows[0]?.count ?? 0, overdue: rows[0]?.overdue ?? 0 };
        },
        OPERATION,
      ),

    existence: async (keys) => {
      const result = new Map<PendingProviderKey, PendingExistence>();
      if (keys.length === 0) return result;
      const columns = keys.flatMap((key, i) => {
        const rows = PENDING_ROW_QUERIES[key](p);
        return [
          sql`exists (select 1 from (${rows}) t where t.overdue) as ${sql.identifier(`o${i}`)}`,
          sql`exists (select 1 from (${rows}) t where not t.overdue) as ${sql.identifier(`d${i}`)}`,
        ];
      });
      const rows = (await tx.execute(
        sql`select ${sql.join(columns, sql`, `)}`,
      )) as unknown as Record<string, boolean>[];
      keys.forEach((key, i) =>
        result.set(key, {
          overdue: rows[0]?.[`o${i}`] === true,
          notOverdue: rows[0]?.[`d${i}`] === true,
        }),
      );
      return result;
    },

    legacyGroups: async () => {
      const pgrs = (await tx.execute(sql`
        select lp.id as "id", co.razao_social as "company", lp.valid_until::text as "validUntil"
        from (${latestPublishedPgr(p)}) lp
        join public.companies co on co.id = lp.company_id and co.org_id = ${p.orgId}
        where lp.valid_until < ${p.today}
        order by lp.valid_until asc, lp.id asc
        limit ${CAP}
      `)) as unknown as {
        id: string;
        company: string | null;
        validUntil: string | null;
      }[];
      const controls = (await tx.execute(sql`
        select cm.id as "id", cm.risk_id as "riskId", r.description as "description",
          cm.action_deadline::text as "deadline"
        from public.control_measures cm
        join public.risks r on r.id = cm.risk_id and r.org_id = ${p.orgId}
        where cm.org_id = ${p.orgId} and cm.applicable = true
          and cm.action_deadline < ${p.today}
        order by cm.action_deadline asc, cm.id asc
        limit ${CAP}
      `)) as unknown as {
        id: string;
        riskId: string;
        description: string;
        deadline: string | null;
      }[];
      const stock = (await tx.execute(sql`
        select s.id as "id", c.name as "name", s.balance as "balance",
          s.min_quantity as "minQuantity"
        from public.epi_stock s
        join public.epi_catalog c on c.id = s.catalog_id and c.org_id = ${p.orgId}
        where s.org_id = ${p.orgId} and s.balance < s.min_quantity
        order by s.balance asc, s.id asc
        limit ${CAP}
      `)) as unknown as {
        id: string;
        name: string;
        balance: number;
        minQuantity: number;
      }[];

      // NOB-110 (F6a/F6b/F6c2): grupos da Medicina no contrato legado da REST, na MESMA
      // transação (tenant + ator → RLS `*_actor_scope`). Nada clínico: nome, situação e prazo.
      const riskChanges = await orgRiskChangePendingsTx(tx, p.orgId, p.today);
      // Revisão F6a (P2): qualquer pendência (inclusive "a avaliar") com prazo anterior a hoje
      // está atrasada.
      const isLate = (r: { deadline: string | null }) =>
        r.deadline !== null && r.deadline < p.today;
      const communications = await orgOpenCommunicationsTx(tx, p.orgId);
      const catNotices = await orgPendingCatNoticesTx(tx, p.orgId);
      const custody = await orgPendingCustodyTransfersTx(tx, p.orgId);
      const immunization = await orgImmunizationPendenciesTx(tx, p.orgId, p.today);

      return {
        medicalCommunicationsOpen: communications.slice(0, CAP).map((c) => ({
          id: c.id,
          primary: c.companyName,
          secondary: `${c.statusLabel} · ${c.subject}`,
          href: `/companies/${c.companyId}/pgr-communications/${c.id}`,
        })),
        medicalCommunicationsOpenTotal: communications.length,
        catNoticesPending: catNotices.slice(0, CAP).map((c) => ({
          id: c.id,
          primary: c.employeeName,
          secondary: c.label,
          href: `/employees/${c.employeeId}`,
        })),
        catNoticesPendingTotal: catNotices.length,
        custodyTransfersPending: custody.slice(0, CAP).map((c) => ({
          id: c.id,
          primary: c.companyName,
          secondary: c.label,
          href: `/custody-transfers/${c.id}`,
        })),
        custodyTransfersPendingTotal: custody.length,
        immunizationPending: immunization.slice(0, CAP).map((g) => ({
          id: `${g.companyId}:${g.gesId}`,
          primary: `${g.companyName} · GES ${g.gesName}`,
          overdue: g.overdue > 0,
          secondary: `${g.workersWithPendency} trabalhador(es) com imunização pendente${g.overdue ? ` · ${g.overdue} reforço(s) atrasado(s)` : ""}`,
          href: `/companies/${g.companyId}/immunization`,
        })),
        immunizationPendingTotal: immunization.length,
        immunizationOverdueTotal: immunization.filter((g) => g.overdue > 0).length,
        riskChangeExamsPending: riskChanges.slice(0, CAP).map((r) => ({
          id: r.changeId,
          primary: r.employeeName,
          overdue: isLate(r),
          secondary: `${r.statusLabel}${r.deadline ? ` · prazo ${r.deadline}` : ""}`,
          href: `/employees/${r.employeeId}`,
        })),
        riskChangeExamsPendingTotal: riskChanges.length,
        riskChangeExamsOverdueTotal: riskChanges.filter(isLate).length,
        pgrsExpired: pgrs.map((r) => ({
          id: r.id,
          primary: r.company ?? "PGR",
          secondary: `Venceu em ${r.validUntil ?? "—"}`,
          href: `/pgr/${r.id}`,
        })),
        controlsOverdue: controls.map((r) => ({
          id: r.id,
          primary: r.description,
          secondary: `Prazo ${r.deadline ?? "—"}`,
          href: `/risks/${r.riskId}`,
        })),
        episLowStock: stock.map((r) => ({
          id: r.id,
          primary: r.name,
          secondary: `Saldo ${r.balance} (mínimo ${r.minQuantity})`,
          href: "/epi-stock",
        })),
      };
    },
  };
}

/**
 * Abre UMA transação `withOrg` (tenant da sessão + ator → `*_actor_scope`) e entrega o leitor.
 * Sem segunda conexão e sem N+1: um comando por provedor, cada um no seu savepoint.
 */
export async function readPending<T>(
  orgId: string,
  userId: string,
  fn: (reader: PendingReader) => Promise<T>,
): Promise<T> {
  const params = pendingParams(orgId, userId);
  return withOrg(orgId, (tx) => fn(reader(tx as FactTx, params)));
}

/**
 * Só os grupos legados (top 5), sem provedores — o contrato de antes da P9, usado pelos testes de
 * integração da Medicina (F6a/F6b/F6c2). Mesma transação/RLS de `readPending`.
 */
export async function getPendingItemGroups(
  orgId: string,
  userId = "",
): Promise<PendingItemGroups> {
  return readPending(orgId, userId, (r) => r.legacyGroups());
}
