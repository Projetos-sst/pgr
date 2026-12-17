import "server-only";

import { and, eq, sql, type SQL } from "drizzle-orm";

import { todayInSaoPaulo } from "@/shared/dates";
import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import type { PendingItemGroups } from "@/shared/domains/platform/pending-items";
import {
  countPendingRows,
  PENDING_CA_DUE_WINDOW_DAYS,
  PENDING_DUE_WINDOW_DAYS,
  type PendingCounts,
  type PendingProviderKey,
  type PendingRow,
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
 * M4 — linha de um provedor lida em TypeScript: a situação de alguns grupos da Medicina é
 * DERIVADA em código (eventos da comunicação, do termo de custódia, da mudança de riscos; doses e
 * reforços da imunização). Para não divergir, o provedor reaproveita a MESMA função `org*Tx` dos
 * grupos legados, no savepoint da mesma transação (tenant + ator + RLS), e descarta nomes e
 * textos: fica só `overdue` e o id do alvo (`focus`, empresa ou trabalhador).
 */
type PendingRowsLoader = (tx: FactTx, p: PendingQueryParams) => Promise<PendingRow[]>;
/**
 * Leitura em TypeScript + o `exists` de CANDIDATO que o sino põe no comando único (P2-1 da
 * revisão da M4): condição NECESSÁRIA e barata (sem candidato, não há pendência), lida na mesma
 * transação/RLS. O sino só chama `loadRows` quando há candidato. `exact`: o candidato É o
 * critério (as linhas nunca vêm atrasadas) e o sino nem chama `loadRows`.
 */
type PendingRowsLoaderSource = {
  loadRows: PendingRowsLoader;
  candidate: (p: PendingQueryParams) => SQL;
  exact?: true;
};
/** Fonte de um provedor: consulta SQL (uma linha por pendência) ou leitura em TypeScript. */
export type PendingRowSource = PendingRowsQuery | PendingRowsLoaderSource;

/** Mudança de riscos atrasada (revisão F6a, P2): prazo anterior a hoje, inclusive "a avaliar". */
function riskChangeLate(r: { deadline: string | null }, today: string): boolean {
  return r.deadline !== null && r.deadline < today;
}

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
 * a ter a sua consulta.
 */
export const PENDING_ROW_QUERIES: Record<PendingProviderKey, PendingRowSource> = {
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
  // M4 — Medicina: os MESMOS critérios dos grupos legados (as mesmas funções `org*Tx`).
  medical_communications_open: {
    // Candidato: comunicação (com a empresa) sem evento de encerramento ou cancelamento — as
    // únicas situações não abertas de `deriveCommunicationStatus`.
    candidate: (p) => sql`exists (
      select 1 from public.medical_pgr_communications c
      join public.companies co on co.id = c.company_id and co.org_id = ${p.orgId}
      where c.org_id = ${p.orgId} and not exists (
        select 1 from public.medical_pgr_communication_events ev
        where ev.org_id = ${p.orgId} and ev.communication_id = c.id
          and ev.kind in ('closed', 'cancelled')
      )
    )`,
    loadRows: async (tx, p) =>
      (await orgOpenCommunicationsTx(tx, p.orgId)).map((c) => ({
        overdue: false,
        focus: c.companyId,
      })),
  },
  cat_notices_pending: {
    // EXATO (= `orgPendingCatNoticesTx`: indicação com o trabalhador, sem nenhum desfecho). A
    // contagem segue pela função (o `focus` vem dela); o sino lê só este `exists`.
    exact: true,
    candidate: (p) => sql`exists (
      select 1 from public.medical_cat_notices n
      join public.employees e on e.id = n.employee_id and e.org_id = ${p.orgId}
      where n.org_id = ${p.orgId} and not exists (
        select 1 from public.medical_cat_notice_events ev
        where ev.org_id = ${p.orgId} and ev.notice_id = n.id
      )
    )`,
    loadRows: async (tx, p) =>
      (await orgPendingCatNoticesTx(tx, p.orgId)).map((c) => ({
        overdue: false,
        focus: c.employeeId,
      })),
  },
  custody_transfers_pending: {
    // Candidato: termo (com a empresa) sem evento ou com algum evento que deixa pendente
    // (`successor_designated`, `not_received`). Pendente exige o ÚLTIMO evento nesse conjunto ou
    // nenhum; o candidato não depende da ordem (mais fraco, sempre necessário).
    candidate: (p) => sql`exists (
      select 1 from public.medical_record_custody_transfers t
      join public.companies co on co.id = t.company_id and co.org_id = t.org_id
      where t.org_id = ${p.orgId} and (
        not exists (
          select 1 from public.medical_record_custody_transfer_events ev
          where ev.org_id = ${p.orgId} and ev.transfer_id = t.id
        ) or exists (
          select 1 from public.medical_record_custody_transfer_events ev
          where ev.org_id = ${p.orgId} and ev.transfer_id = t.id
            and ev.kind in ('successor_designated', 'not_received')
        )
      )
    )`,
    loadRows: async (tx, p) =>
      (await orgPendingCustodyTransfersTx(tx, p.orgId)).map((c) => ({
        overdue: false,
        focus: c.companyId,
      })),
  },
  // Uma linha por GES com pendência (como `immunizationPendingTotal`); atrasado = há reforço
  // atrasado no GES (como `immunizationOverdueTotal`).
  immunization_pending: {
    // Candidato: requisito ativo com algum trabalhador não desligado no GES, da mesma empresa
    // (sem isso `countFacts` não tem o que contar). A regra de doses e reforços fica na função.
    candidate: (p) => sql`exists (
      select 1 from public.occupational_immunization_requirements r
      join public.employees e on e.org_id = ${p.orgId} and e.ges_id = r.ges_id
        and e.company_id = r.company_id and e.status <> 'dismissed'
      where r.org_id = ${p.orgId} and r.status = 'active'
    )`,
    loadRows: async (tx, p) =>
      (await orgImmunizationPendenciesTx(tx, p.orgId, p.today)).map((g) => ({
        overdue: g.overdue > 0,
        focus: g.companyId,
      })),
  },
  risk_change_exams_pending: {
    // Candidato: mudança de lotação, com o trabalhador, numa empresa com Medicina ativa. Não há
    // condição mais estreita sem reescrever a regra (avaliações, casamento de exames, atraso):
    // uma mudança antiga pode seguir atrasada. Follow-up: filtrar os estados terminais.
    candidate: (p) => sql`exists (
      select 1 from public.employee_assignment_changes c
      join public.employees e on e.id = c.employee_id and e.org_id = ${p.orgId}
      join public.company_modules cm on cm.org_id = ${p.orgId} and cm.company_id = c.company_id
        and cm.module = 'medicine' and cm.enabled = true
      where c.org_id = ${p.orgId}
    )`,
    loadRows: async (tx, p) =>
      (await orgRiskChangePendingsTx(tx, p.orgId, p.today)).map((r) => ({
        overdue: riskChangeLate(r, p.today),
        focus: r.employeeId,
      })),
  },
};

/** Há linha vencida? Há linha não vencida? (o sino separa vencido × a vencer sem contar). */
export type PendingExistence = { overdue: boolean; notOverdue: boolean };

/** Leituras das Pendências dentro de UMA transação `withOrg` (pool `max:1`: sempre em série). */
export type PendingReader = {
  /** Áreas do escopo do próprio colaborador (savepoint próprio). */
  scopeAreas(): Promise<FactRead<AccessArea[]>>;
  /** Contagem de um provedor num savepoint: a falha dele não derruba os outros. */
  counts(key: PendingProviderKey): Promise<FactRead<PendingCounts>>;
  /**
   * §17 — contagens de vários provedores SQL num ÚNICO comando, sem savepoint (o dashboard: um
   * número por provedor, mesma consulta e mesmos parâmetros das Pendências, sem multiplicar
   * comandos). Lança em falha, como o resto do dashboard. Só provedores SQL; um provedor lido em
   * TypeScript (Medicina) lança `Error`, porque o dashboard não os usa.
   */
  countMany(
    keys: readonly PendingProviderKey[],
  ): Promise<Map<PendingProviderKey, PendingCounts>>;
  /**
   * Leitura mínima do sino: um único comando `select exists(…), …` (provedores SQL + os
   * candidatos da Medicina) e, só para o provedor da Medicina com candidato e sem `exists` exato,
   * a função `org*Tx` dele — na mesma transação, sem savepoint. Lança em falha.
   */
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
          const source = PENDING_ROW_QUERIES[key];
          if (typeof source !== "function")
            return countPendingRows(await source.loadRows(sp, p));
          const rows = (await sp.execute(sql`
            select count(*)::int as "count",
              (count(*) filter (where t.overdue))::int as "overdue"
            from (${source(p)}) t
          `)) as unknown as PendingCounts[];
          return { count: rows[0]?.count ?? 0, overdue: rows[0]?.overdue ?? 0 };
        },
        OPERATION,
      ),

    countMany: async (keys) => {
      const result = new Map<PendingProviderKey, PendingCounts>();
      if (keys.length === 0) return result;
      const columns = keys.map((key, i) => {
        const source = PENDING_ROW_QUERIES[key];
        if (typeof source !== "function")
          throw new Error(`countMany: provedor ${key} não é SQL`);
        return sql`(select json_build_object(
          'count', count(*)::int,
          'overdue', (count(*) filter (where t.overdue))::int
        ) from (${source(p)}) t) as ${sql.identifier(`k${i}`)}`;
      });
      const [row] = (await tx.execute(
        sql`select ${sql.join(columns, sql`, `)}`,
      )) as unknown as Record<string, PendingCounts>[];
      for (const [i, key] of keys.entries()) {
        const value = row?.[`k${i}`];
        result.set(key, { count: value?.count ?? 0, overdue: value?.overdue ?? 0 });
      }
      return result;
    },

    existence: async (keys) => {
      const result = new Map<PendingProviderKey, PendingExistence>();
      if (keys.length === 0) return result;
      const columns = keys.flatMap((key, i) => {
        const source = PENDING_ROW_QUERIES[key];
        if (typeof source !== "function")
          return [sql`${source.candidate(p)} as ${sql.identifier(`c${i}`)}`];
        const rows = source(p);
        return [
          sql`exists (select 1 from (${rows}) t where t.overdue) as ${sql.identifier(`o${i}`)}`,
          sql`exists (select 1 from (${rows}) t where not t.overdue) as ${sql.identifier(`d${i}`)}`,
        ];
      });
      const [row] = (await tx.execute(
        sql`select ${sql.join(columns, sql`, `)}`,
      )) as unknown as Record<string, boolean>[];
      // Em série (uma conexão): a função `org*Tx` só para o candidato que não é exato.
      for (const [i, key] of keys.entries()) {
        const source = PENDING_ROW_QUERIES[key];
        if (typeof source === "function") {
          result.set(key, {
            overdue: row?.[`o${i}`] === true,
            notOverdue: row?.[`d${i}`] === true,
          });
          continue;
        }
        const candidate = row?.[`c${i}`] === true;
        if (!candidate || source.exact) {
          result.set(key, { overdue: false, notOverdue: candidate });
          continue;
        }
        const rows = await source.loadRows(tx, p);
        result.set(key, {
          overdue: rows.some((r) => r.overdue),
          notOverdue: rows.some((r) => !r.overdue),
        });
      }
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
      // A área do colaborador com escopo vem da RLS de `company_modules` (M4, ver api-design).
      const riskChanges = await orgRiskChangePendingsTx(tx, p.orgId, p.today);
      // Revisão F6a (P2): qualquer pendência (inclusive "a avaliar") com prazo anterior a hoje
      // está atrasada.
      const isLate = (r: { deadline: string | null }) => riskChangeLate(r, p.today);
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
 * §17 — o leitor das Pendências sobre uma transação `withOrg` JÁ aberta (o dashboard lê os mesmos
 * provedores na transação dele, sem uma segunda). Tenant e usuário da sessão, nunca de input.
 */
export function pendingReaderTx(
  tx: FactTx,
  orgId: string,
  userId: string,
): PendingReader {
  return reader(tx, pendingParams(orgId, userId));
}

/**
 * Abre UMA transação `withOrg` (tenant da sessão + ator → `*_actor_scope`) e entrega o leitor.
 * Sem segunda conexão e sem N+1: na página, cada provedor no seu savepoint (um comando por
 * provedor SQL; os da Medicina, os comandos fixos da função `org*Tx`); no sino, um comando único
 * mais as funções da Medicina com candidato.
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
