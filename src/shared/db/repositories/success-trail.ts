import "server-only";

import { and, asc, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";

import type { AccessArea } from "@/shared/domains/platform/access-scopes";
import { reduceApprovalReview } from "@/shared/domains/pgr/document-approval";
import type {
  CompanyTrailCounts,
  CompanyTrailFactGroup,
  GroupedFactRead,
} from "@/shared/domains/platform/trail-tracks";
import { PGR_REF } from "@/shared/domains/platform/trail-tracks";
import { resolvePageParams, type PageParams, type Paginated } from "@/shared/pagination";

import {
  companies,
  companyModules,
  controlMeasures,
  employees,
  epiCatalog,
  ges,
  gesJobRoles,
  inspections,
  memberAccessScopes,
  pgr,
  pgrDocumentApprovals,
  risks,
  trainingRecords,
  workUnits,
} from "../schema";
import { withOrg } from "../with-org";
import { readFactGroup, type FactTx } from "./fact-group";
import { readMedicineFacts } from "./success-trail-medicine";
import { notReplaced, replacedGesIdsTx } from "./ges-lineage";

/**
 * Fatos da Trilha por empresa (F8 · P4, §3.2 e §3.5) — só leitura, só contagens e estado.
 *
 * - Uma transação `withOrg` por leitura (tenant da sessão + ator, que aciona as policies
 *   `*_actor_scope`), sem segunda conexão; cada grupo de fatos num SAVEPOINT próprio, para que
 *   a falha de um grupo não zere os outros.
 * - Cada grupo é UMA consulta (ou poucas) com `GROUP BY company_id` sobre as empresas da página:
 *   o número de consultas não cresce com o número de empresas (sem N+1).
 * - O `companyId` pedido é só um filtro: a empresa passa pela RLS (outro tenant ou fora do escopo
 *   do colaborador → não aparece). Todo fato é agrupado pela própria empresa: o fato de uma
 *   empresa nunca conclui etapa de outra.
 * - Sigilo: só existência, estado e contagem. O id do revisor designado e o autor do PGR só
 *   servem para decidir, no servidor, se quem pede é o revisor; não saem no payload.
 */

const OPERATION = "platform.onboarding.company_facts";
const countExpr = sql<number>`count(*)::int`;

export type TrailCompanyRow = { id: string; name: string };

export type CompanyTrailFactsRow = TrailCompanyRow & {
  reads: GroupedFactRead[];
  /** Revisor designado em vigor no PGR de referência (só para decidir quem age na P10a). */
  reviewerUserId: string | null;
  /** Elaborador do PGR de referência (não aprova o próprio PGR). */
  pgrCreatedBy: string | null;
  /**
   * Conta vinculada do coordenador do PCMSO em vigor (só no detalhe, F8 · M1): decide, no
   * servidor, se quem pede é o coordenador. Não sai no payload.
   */
  coordinatorUserId: string | null;
};

export type CompanyTrailFactsResult<T> = T & {
  /**
   * Áreas de escopo do colaborador por empresa; `null` = não lidas (administrador, que nunca é
   * restrito) ou leitura falhou (então `accessFailed`).
   */
  scopes: ReadonlyMap<string, AccessArea[]> | null;
  /** Total de linhas de escopo do colaborador (0 = sem restrição). */
  scopeCount: number;
  accessFailed: boolean;
};

type Counts = Partial<CompanyTrailCounts>;

function grouped(
  rows: readonly { companyId: string | null; n: number }[],
  key: keyof CompanyTrailCounts,
  into: Map<string, Counts>,
): void {
  for (const row of rows) {
    if (!row.companyId) continue;
    into.set(row.companyId, { ...into.get(row.companyId), [key]: row.n });
  }
}

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );

type GroupState = {
  reads: GroupedFactRead[];
  reviewer: Map<string, string | null>;
  createdBy: Map<string, string | null>;
  coordinatorUser: Map<string, string>;
};

async function readServices(tx: FactTx, orgId: string, ids: string[]) {
  return readFactGroup(
    tx,
    "services",
    async (sp) => {
      const rows = await sp
        .select({ companyId: companyModules.companyId, module: companyModules.module })
        .from(companyModules)
        .where(
          and(
            eq(companyModules.orgId, orgId),
            eq(companyModules.enabled, true),
            inArray(companyModules.companyId, ids),
          ),
        );
      const byCompany = new Map<string, Counts>();
      for (const row of rows) {
        if (row.module !== "pgr" && row.module !== "medicine") continue;
        const key = row.module === "pgr" ? "pgrEnabled" : "medicineEnabled";
        byCompany.set(row.companyId, { ...byCompany.get(row.companyId), [key]: 1 });
      }
      return byCompany;
    },
    OPERATION,
  );
}

async function readRegistry(tx: FactTx, orgId: string, ids: string[]) {
  return readFactGroup(
    tx,
    "registry",
    async (sp) => {
      const current = notReplaced(ges.id, await replacedGesIdsTx(sp, orgId));
      const [units, groups, groupsWithRoles, people] = await Promise.all([
        sp
          .select({ companyId: workUnits.companyId, n: countExpr })
          .from(workUnits)
          .where(and(eq(workUnits.orgId, orgId), inArray(workUnits.companyId, ids)))
          .groupBy(workUnits.companyId),
        sp
          .select({ companyId: ges.companyId, n: countExpr })
          .from(ges)
          .where(and(eq(ges.orgId, orgId), inArray(ges.companyId, ids), current))
          .groupBy(ges.companyId),
        sp
          .select({
            companyId: ges.companyId,
            n: sql<number>`count(distinct ${ges.id})::int`,
          })
          .from(ges)
          .innerJoin(
            gesJobRoles,
            and(eq(gesJobRoles.gesId, ges.id), eq(gesJobRoles.orgId, orgId)),
          )
          .where(and(eq(ges.orgId, orgId), inArray(ges.companyId, ids), current))
          .groupBy(ges.companyId),
        sp
          .select({ companyId: employees.companyId, n: countExpr })
          .from(employees)
          .where(and(eq(employees.orgId, orgId), inArray(employees.companyId, ids)))
          .groupBy(employees.companyId),
      ]);
      const byCompany = new Map<string, Counts>();
      grouped(units, "workUnits", byCompany);
      grouped(groups, "ges", byCompany);
      grouped(groupsWithRoles, "gesWithRoles", byCompany);
      grouped(people, "employees", byCompany);
      return byCompany;
    },
    OPERATION,
  );
}

async function readRisks(tx: FactTx, orgId: string, ids: string[]) {
  return readFactGroup(
    tx,
    "risks",
    async (sp) => {
      const current = notReplaced(ges.id, await replacedGesIdsTx(sp, orgId));
      const [riskRows, measureRows] = await Promise.all([
        sp
          .select({ companyId: ges.companyId, n: countExpr })
          .from(risks)
          .innerJoin(ges, and(eq(ges.id, risks.gesId), eq(ges.orgId, orgId)))
          .where(and(eq(risks.orgId, orgId), inArray(ges.companyId, ids), current))
          .groupBy(ges.companyId),
        sp
          .select({ companyId: ges.companyId, n: countExpr })
          .from(controlMeasures)
          .innerJoin(
            risks,
            and(eq(risks.id, controlMeasures.riskId), eq(risks.orgId, orgId)),
          )
          .innerJoin(ges, and(eq(ges.id, risks.gesId), eq(ges.orgId, orgId)))
          .where(
            and(eq(controlMeasures.orgId, orgId), inArray(ges.companyId, ids), current),
          )
          .groupBy(ges.companyId),
      ]);
      const byCompany = new Map<string, Counts>();
      grouped(riskRows, "risks", byCompany);
      grouped(measureRows, "measures", byCompany);
      return byCompany;
    },
    OPERATION,
  );
}

type RefPgrRow = {
  id: string;
  companyId: string;
  published: boolean;
  createdBy: string | null;
  linked: number;
  signatureStatus: string | null;
  /** A última solicitação está `pending` e ainda não expirou. */
  signaturePending: boolean | null;
};

/**
 * PGR: quantidade por empresa + o PGR de referência de cada empresa (o publicado mais recente,
 * se houver; senão o mais recente), com os GES vinculados e a última solicitação de assinatura.
 * Duas consultas para todas as empresas.
 */
async function readPgr(tx: FactTx, orgId: string, ids: string[]) {
  return readFactGroup(
    tx,
    "pgr",
    async (sp) => {
      const [totals, refRows] = await Promise.all([
        sp
          .select({ companyId: pgr.companyId, n: countExpr })
          .from(pgr)
          .where(and(eq(pgr.orgId, orgId), inArray(pgr.companyId, ids)))
          .groupBy(pgr.companyId),
        sp.execute(sql`
          with ref as (
            select distinct on (p.company_id)
              p.id, p.company_id, p.published_at, p.created_by
            from public.pgr p
            where p.org_id = ${orgId} and p.company_id in (${idList(ids)})
            order by p.company_id, (p.published_at is not null) desc,
              p.published_at desc nulls last, p.created_at desc, p.id desc
          )
          select ref.id as "id", ref.company_id as "companyId",
            (ref.published_at is not null) as "published", ref.created_by as "createdBy",
            (select count(*)::int from public.pgr_ges pg
              where pg.org_id = ${orgId} and pg.pgr_id = ref.id) as "linked",
            last_sr.status as "signatureStatus",
            (last_sr.status = 'pending' and last_sr.expires_at > now()) as "signaturePending"
          from ref
          left join lateral (
            select sr.status::text as status, sr.expires_at from public.signature_requests sr
            where sr.org_id = ${orgId} and sr.target_type = 'pgr' and sr.target_id = ref.id
            order by sr.created_at desc, sr.id desc limit 1
          ) last_sr on true
        `),
      ]);
      const byCompany = new Map<string, Counts>();
      grouped(totals, "pgrs", byCompany);
      const refs = new Map<string, RefPgrRow>();
      for (const row of refRows as unknown as RefPgrRow[]) {
        refs.set(row.companyId, row);
        byCompany.set(row.companyId, {
          ...byCompany.get(row.companyId),
          refLinkedGes: row.linked,
          refSigned: row.signatureStatus === "signed" ? 1 : 0,
          refSignaturePending: row.signaturePending ? 1 : 0,
          refPublished: row.published ? 1 : 0,
        });
      }
      return { byCompany, refs };
    },
    OPERATION,
  );
}

/** Aprovação do revisor nos PGRs de referência: uma consulta para todos. */
async function readApproval(
  tx: FactTx,
  orgId: string,
  refs: ReadonlyMap<string, RefPgrRow>,
) {
  return readFactGroup(
    tx,
    "approval",
    async (sp) => {
      const pgrIds = [...refs.values()].map((ref) => ref.id);
      const events = pgrIds.length
        ? await sp
            .select({
              pgrId: pgrDocumentApprovals.pgrId,
              id: pgrDocumentApprovals.id,
              seq: pgrDocumentApprovals.seq,
              kind: pgrDocumentApprovals.kind,
              assignmentId: pgrDocumentApprovals.assignmentId,
              reviewerUserId: pgrDocumentApprovals.reviewerUserId,
            })
            .from(pgrDocumentApprovals)
            .where(
              and(
                eq(pgrDocumentApprovals.orgId, orgId),
                inArray(pgrDocumentApprovals.pgrId, pgrIds),
              ),
            )
        : [];
      const byCompany = new Map<string, Counts>();
      const reviewer = new Map<string, string | null>();
      for (const [companyId, ref] of refs) {
        const review = reduceApprovalReview(events.filter((e) => e.pgrId === ref.id));
        // Sem a versão do documento: o parecer favorável aqui é só "decidido"; quem confere se
        // ainda vale (mesmo critério do gate da assinatura) é o núcleo, no detalhe.
        byCompany.set(companyId, {
          approvalRequired: review.required ? 1 : 0,
          approvalAssigned: review.assignment ? 1 : 0,
          approvalDecidedApproved: review.decision?.kind === "approved" ? 1 : 0,
          approvalRejected: review.decision?.kind === "rejected" ? 1 : 0,
          refHasAuthor: ref.createdBy ? 1 : 0,
        });
        reviewer.set(companyId, review.assignment?.reviewerUserId ?? null);
      }
      return { byCompany, reviewer };
    },
    OPERATION,
  );
}

/** Etapas opcionais P12–P16 (só no detalhe da empresa). */
async function readSafety(tx: FactTx, orgId: string, ids: string[]) {
  return readFactGroup(
    tx,
    "safety",
    async (sp) => {
      const inIds = idList(ids);
      const [plans, catalog, epiInUse, orders, trainings, inspectionRows] =
        await Promise.all([
          // Plano de ação: a empresa vem da origem (risco → GES, medida → risco → GES, incidente).
          // Cancelado não conta (mesmo filtro de OS e inspeção).
          sp.execute(sql`
          select x.company_id as "companyId", count(*)::int as "n" from (
            select g.company_id from public.action_plans ap
              join public.risks r on r.id = ap.origin_id and r.org_id = ap.org_id
              join public.ges g on g.id = r.ges_id and g.org_id = ap.org_id
              where ap.org_id = ${orgId} and ap.origin_type = 'risk'
                and ap.status <> 'cancelled'
            union all
            select g.company_id from public.action_plans ap
              join public.control_measures cm on cm.id = ap.origin_id and cm.org_id = ap.org_id
              join public.risks r on r.id = cm.risk_id and r.org_id = ap.org_id
              join public.ges g on g.id = r.ges_id and g.org_id = ap.org_id
              where ap.org_id = ${orgId} and ap.origin_type = 'control_measure'
                and ap.status <> 'cancelled'
            union all
            select a.company_id from public.action_plans ap
              join public.accidents a on a.id = ap.origin_id and a.org_id = ap.org_id
              where ap.org_id = ${orgId} and ap.origin_type = 'incident'
                and ap.status <> 'cancelled'
          ) x where x.company_id in (${inIds}) group by x.company_id
        `),
          // Catálogo de EPI: só itens do tipo EPI (máquina não conta), da empresa ou gerais do
          // escritório (`company_id` nulo). O geral vale para todas porque o formulário normal de
          // EPI oferece "escritório (todas)" como empresa — decisão registrada para o Carlos.
          sp
            .select({ companyId: epiCatalog.companyId, n: countExpr })
            .from(epiCatalog)
            .where(
              and(
                eq(epiCatalog.orgId, orgId),
                eq(epiCatalog.type, "epi"),
                or(inArray(epiCatalog.companyId, ids), isNull(epiCatalog.companyId)),
              ),
            )
            .groupBy(epiCatalog.companyId),
          // §17: EPI em uso na empresa — associado a um risco dela (risco → GES) ou entregue a um
          // funcionário dela. Só item do tipo EPI. O catálogo (da empresa ou geral) só deixa o item
          // disponível; é isto que conclui a etapa.
          sp.execute(sql`
          select x.company_id as "companyId", count(*)::int as "n" from (
            select g.company_id from public.epi_risk er
              join public.epi_catalog c on c.id = er.catalog_id and c.org_id = er.org_id
                and c.type = 'epi'
              join public.risks r on r.id = er.risk_id and r.org_id = er.org_id
              join public.ges g on g.id = r.ges_id and g.org_id = er.org_id
              where er.org_id = ${orgId}
            union all
            select e.company_id from public.epi_delivery_items di
              join public.epi_catalog c on c.id = di.catalog_id and c.org_id = di.org_id
                and c.type = 'epi'
              join public.epi_deliveries d on d.id = di.delivery_id and d.org_id = di.org_id
              join public.employees e on e.id = d.employee_id and e.org_id = di.org_id
              where di.org_id = ${orgId}
          ) x where x.company_id in (${inIds}) group by x.company_id
        `),
          // OS: a empresa vem da obra (ou, sem obra, do funcionário). Cancelada não conta.
          sp.execute(sql`
          select x.company_id as "companyId", count(*)::int as "n" from (
            select coalesce(wu.company_id, e.company_id) as company_id
            from public.service_orders so
              left join public.work_units wu on wu.id = so.work_unit_id and wu.org_id = so.org_id
              left join public.employees e on e.id = so.assigned_employee_id and e.org_id = so.org_id
            where so.org_id = ${orgId} and so.status <> 'cancelled'
          ) x where x.company_id in (${inIds}) group by x.company_id
        `),
          sp
            .select({ companyId: employees.companyId, n: countExpr })
            .from(trainingRecords)
            .innerJoin(
              employees,
              and(
                eq(employees.id, trainingRecords.employeeId),
                eq(employees.orgId, orgId),
              ),
            )
            .where(
              and(eq(trainingRecords.orgId, orgId), inArray(employees.companyId, ids)),
            )
            .groupBy(employees.companyId),
          sp
            .select({ companyId: inspections.companyId, n: countExpr })
            .from(inspections)
            .where(
              and(
                eq(inspections.orgId, orgId),
                inArray(inspections.companyId, ids),
                ne(inspections.status, "cancelled"),
              ),
            )
            .groupBy(inspections.companyId),
        ]);
      const byCompany = new Map<string, Counts>();
      grouped(
        plans as unknown as { companyId: string; n: number }[],
        "actionPlans",
        byCompany,
      );
      const officeWide = catalog.find((row) => row.companyId === null)?.n ?? 0;
      for (const id of ids) {
        const own = catalog.find((row) => row.companyId === id)?.n ?? 0;
        if (own + officeWide > 0)
          byCompany.set(id, { ...byCompany.get(id), epiItems: own + officeWide });
      }
      grouped(
        epiInUse as unknown as { companyId: string; n: number }[],
        "epiInUse",
        byCompany,
      );
      grouped(
        orders as unknown as { companyId: string; n: number }[],
        "serviceOrders",
        byCompany,
      );
      grouped(trainings, "trainings", byCompany);
      grouped(inspectionRows, "inspections", byCompany);
      return byCompany;
    },
    OPERATION,
  );
}

/**
 * Estado do PCMSO por empresa (F8 · P5, hub da empresa — só no detalhe): prévias e assinados
 * vigentes (não substituídos), mesmo critério de `currentSignedPcmsoWhere` do recorte Escritório.
 * Só contagens: nenhum conteúdo do documento sai daqui.
 */
async function readDocuments(tx: FactTx, orgId: string, ids: string[]) {
  return readFactGroup(
    tx,
    "documents",
    async (sp) => {
      const inIds = idList(ids);
      const [previews, current] = await Promise.all([
        sp.execute(sql`
          select d.company_id as "companyId", count(*)::int as "n"
          from public.pcmso_documents d
          where d.org_id = ${orgId} and d.company_id in (${inIds})
          group by d.company_id
        `),
        sp.execute(sql`
          select s.company_id as "companyId", count(*)::int as "n"
          from public.pcmso_signed_documents s
          where s.org_id = ${orgId} and s.company_id in (${inIds})
            and not exists (
              select 1 from public.pcmso_signed_documents r
              where r.org_id = s.org_id and r.replaces_id = s.id
            )
          group by s.company_id
        `),
      ]);
      const byCompany = new Map<string, Counts>();
      grouped(
        previews as unknown as { companyId: string; n: number }[],
        "pcmsoPreviews",
        byCompany,
      );
      grouped(
        current as unknown as { companyId: string; n: number }[],
        "pcmsoCurrentSigned",
        byCompany,
      );
      return byCompany;
    },
    OPERATION,
  );
}

async function readScopes(tx: FactTx, orgId: string, memberUserId: string | undefined) {
  if (!memberUserId) return null;
  return readFactGroup(
    tx,
    "access",
    (sp) =>
      sp
        .selectDistinct({
          companyId: memberAccessScopes.companyId,
          area: memberAccessScopes.area,
        })
        .from(memberAccessScopes)
        .where(
          and(
            eq(memberAccessScopes.orgId, orgId),
            eq(memberAccessScopes.userId, memberUserId),
          ),
        ),
    OPERATION,
  );
}

/**
 * Dispensa do PGR (NR-01 1.8.4, P2-G): só se o ÚLTIMO evento de cada empresa é uma declaração.
 * Uma consulta para todas as empresas. Sozinho não dispensa: o núcleo confere as condições vivas
 * (`pgrExemptInForce`, a mesma regra da tela da dispensa) só para quem declarou.
 */
async function readPgrExemption(tx: FactTx, orgId: string, ids: string[]) {
  return readFactGroup(
    tx,
    "pgr_exemption",
    async (sp) => {
      const rows = (await sp.execute(sql`
        select distinct on (e.company_id) e.company_id as "companyId", e.kind as "kind"
        from public.company_pgr_exemption_declarations e
        where e.org_id = ${orgId} and e.company_id in (${idList(ids)})
        order by e.company_id, e.declared_at desc, e.id desc
      `)) as unknown as { companyId: string; kind: string }[];
      const byCompany = new Map<string, Counts>();
      for (const row of rows)
        byCompany.set(row.companyId, {
          pgrExemptionDeclared: row.kind === "declared" ? 1 : 0,
        });
      return byCompany;
    },
    OPERATION,
  );
}

/** Lê todos os grupos para as empresas dadas, na transação corrente. */
async function readCompanyFacts(
  tx: FactTx,
  orgId: string,
  ids: string[],
  options: { optional: boolean },
): Promise<GroupState> {
  const state: GroupState = {
    reads: [],
    reviewer: new Map(),
    createdBy: new Map(),
    coordinatorUser: new Map(),
  };
  if (ids.length === 0) return state;
  const push = (
    group: CompanyTrailFactGroup,
    read: { ok: true; value: Map<string, Counts> } | { ok: false },
    refs?: Map<string, Record<string, string | null>>,
  ) =>
    state.reads.push(
      read.ok ? { group, ok: true, byCompany: read.value, refs } : { group, ok: false },
    );

  push("services", await readServices(tx, orgId, ids));
  push("registry", await readRegistry(tx, orgId, ids));
  push("risks", await readRisks(tx, orgId, ids));
  const pgrRead = await readPgr(tx, orgId, ids);
  if (pgrRead.ok) {
    const refs = new Map<string, Record<string, string | null>>();
    for (const [companyId, ref] of pgrRead.value.refs) {
      refs.set(companyId, { [PGR_REF]: ref.id });
      state.createdBy.set(companyId, ref.createdBy);
    }
    push("pgr", { ok: true, value: pgrRead.value.byCompany }, refs);
    const approval = await readApproval(tx, orgId, pgrRead.value.refs);
    push(
      "approval",
      approval.ok ? { ok: true, value: approval.value.byCompany } : approval,
    );
    if (approval.ok) state.reviewer = approval.value.reviewer;
  } else {
    // Sem o PGR de referência não há como ler a aprovação: o grupo também fica em erro.
    push("pgr", pgrRead);
    push("approval", { ok: false });
  }
  push("pgr_exemption", await readPgrExemption(tx, orgId, ids));
  if (options.optional) {
    push("safety", await readSafety(tx, orgId, ids));
    push("documents", await readDocuments(tx, orgId, ids));
    const medicine = await readMedicineFacts(tx, orgId, ids);
    push(
      "medicine",
      medicine.ok ? { ok: true, value: medicine.value.byCompany } : medicine,
    );
    if (medicine.ok) state.coordinatorUser = medicine.value.coordinatorUser;
  }
  return state;
}

function toRows(
  companyRows: TrailCompanyRow[],
  state: GroupState,
): CompanyTrailFactsRow[] {
  return companyRows.map((company) => ({
    ...company,
    reads: state.reads,
    reviewerUserId: state.reviewer.get(company.id) ?? null,
    pgrCreatedBy: state.createdBy.get(company.id) ?? null,
    coordinatorUserId: state.coordinatorUser.get(company.id) ?? null,
  }));
}

async function withScopes<T>(
  tx: FactTx,
  orgId: string,
  memberUserId: string | undefined,
  value: T,
): Promise<CompanyTrailFactsResult<T>> {
  const read = await readScopes(tx, orgId, memberUserId);
  if (!read) return { ...value, scopes: null, scopeCount: 0, accessFailed: false };
  if (!read.ok) return { ...value, scopes: null, scopeCount: 0, accessFailed: true };
  const scopes = new Map<string, AccessArea[]>();
  for (const row of read.value)
    scopes.set(row.companyId, [...(scopes.get(row.companyId) ?? []), row.area]);
  return { ...value, scopes, scopeCount: read.value.length, accessFailed: false };
}

export type TrailCompanyListParams = PageParams & { search?: string };

/**
 * Página de empresas visíveis com os fatos das trilhas essenciais (lista de
 * `/getting-started`). As opcionais (P7, P12–P16) não são lidas aqui.
 */
export async function listTrailCompanyFacts(
  orgId: string,
  params: TrailCompanyListParams = {},
  memberUserId?: string,
): Promise<CompanyTrailFactsResult<Paginated<CompanyTrailFactsRow>>> {
  const { limit, offset } = resolvePageParams(params);
  const search = params.search?.trim();
  const filters: SQL[] = [eq(companies.orgId, orgId)];
  if (search) {
    const term = `%${search}%`;
    filters.push(or(ilike(companies.razaoSocial, term), ilike(companies.cnpj, term))!);
  }
  const where = and(...filters);
  return withOrg(orgId, async (tx) => {
    const t = tx as FactTx;
    const [page, [totalRow]] = await Promise.all([
      t
        .select({ id: companies.id, name: companies.razaoSocial })
        .from(companies)
        .where(where)
        .orderBy(asc(companies.razaoSocial), asc(companies.id))
        .limit(limit)
        .offset(offset),
      t.select({ n: countExpr }).from(companies).where(where),
    ]);
    const state = await readCompanyFacts(
      t,
      orgId,
      page.map((row) => row.id),
      { optional: false },
    );
    return withScopes(t, orgId, memberUserId, {
      rows: toRows(page, state),
      total: totalRow?.n ?? 0,
    });
  });
}

/**
 * Fatos completos (essenciais e opcionais) de UMA empresa visível. `null` quando a empresa não
 * existe, é de outro tenant ou está fora do escopo do colaborador (a RLS a esconde).
 */
export async function getCompanyTrailFacts(
  orgId: string,
  companyId: string,
  memberUserId?: string,
): Promise<CompanyTrailFactsResult<{ row: CompanyTrailFactsRow }> | null> {
  return withOrg(orgId, async (tx) => {
    const t = tx as FactTx;
    const [company] = await t
      .select({ id: companies.id, name: companies.razaoSocial })
      .from(companies)
      .where(and(eq(companies.orgId, orgId), eq(companies.id, companyId)));
    if (!company) return null;
    const state = await readCompanyFacts(t, orgId, [company.id], { optional: true });
    return withScopes(t, orgId, memberUserId, { row: toRows([company], state)[0]! });
  });
}
