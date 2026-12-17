/**
 * F8 · P4 — Trilha por empresa e serviço contra Postgres efêmero, pelo papel de runtime:
 * outro tenant → 404; colaborador com escopo não vê empresa fora dele; empresa sem módulo não
 * mostra a trilha; um fato da empresa A não conclui etapa da B; PGR em rascunho não conclui;
 * falha de um grupo isolada (savepoint); a REST espelha a Server Action. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

const mockStaff = jest.fn();
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator", "org:admin", "org:member"]),
  requireOfficeStaff: () => mockStaff(),
}));

import { GET as listRoute } from "@/app/api/v1/onboarding/companies/route";
import { GET as detailRoute } from "@/app/api/v1/onboarding/companies/[id]/route";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getOnboardingFacts } from "@/shared/db/repositories/dashboard";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { runAsActor } from "@/shared/db/session-actor";
import type { TrailTrackView } from "@/shared/domains/platform/trail-tracks";
import {
  getCompanyTrailAction,
  listTrailCompaniesAction,
} from "@/shared/server/actions/platform/onboarding";
import {
  getCompanyTrail,
  listTrailCompanies,
} from "@/shared/server/platform/onboarding-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const COMPANY_NO_MODULE = "44444444-4444-4444-4444-444444444444";

function ctx(userId: string, role: string, tenantId = "org_a"): TenantContext {
  return { userId, tenantId, role, plan: "pro" };
}

const as = <T>(c: TenantContext, fn: (c: TenantContext) => Promise<T>) =>
  runAsActor(c.userId, () => fn(c));

const track = (tracks: TrailTrackView[], key: string) =>
  tracks.find((t) => t.key === key)!;
const status = (tracks: TrailTrackView[], key: string) =>
  track(tracks, "pgr").steps.find((s) => s.key === key)?.status;

function restRequest(path: string, userId: string, role: string, tenant = "org_a") {
  return new NextRequest(`http://localhost/api/v1/onboarding/companies${path}`, {
    headers: { "x-dev-tenant": tenant, "x-dev-user": userId, "x-dev-role": role },
  });
}
const detail = (id: string, userId: string, role: string, tenant?: string) =>
  detailRoute(restRequest(`/${id}`, userId, role, tenant), {
    params: Promise.resolve({ id }),
  });

(shouldRun ? describe : describe.skip)("Trilha — recortes Empresa e Serviço", () => {
  let admin: ReturnType<typeof postgres>;
  const oldEnv = { ...process.env };
  const OWNER = ctx(X.owner, "owner");
  const SCOPED = ctx(X.scoped, "collaborator");
  const HEALTH = ctx(X.healthOnly, "collaborator");

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.scoped}, ${I.companyA}, null, 'safety', ${X.owner}),
      ('org_a', ${X.healthOnly}, ${I.companyA}, null, 'health', ${X.owner})`;
    // Empresa nova, sem nenhum serviço (nasce assim desde o NOB-100).
    await admin`insert into companies (id, org_id, cnpj, razao_social)
      values (${COMPANY_NO_MODULE}, 'org_a', '44555666000177', 'C Sem Servico Ltda')`;
    // Empresa A: o PGR base fica assinado e publicado (documento disponível).
    await admin`insert into signature_requests
      (org_id, target_type, target_id, token_hash, payload, status, expires_at, used_at)
      values ('org_a', 'pgr', ${I.pgrA}, 'p4-hash-a', '{}'::jsonb, 'signed',
              now() + interval '1 day', now())`;
    await admin`update pgr set published_at = now() where id = ${I.pgrA}`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  afterAll(async () => {
    process.env = oldEnv;
    await admin?.end({ timeout: 5 });
  });

  beforeEach(() => mockStaff.mockResolvedValue(OWNER));

  it("administrador: lista só as empresas do próprio tenant, com o resumo por serviço", async () => {
    const page = await as(OWNER, (c) => listTrailCompanies(c));
    expect(page.total).toBe(3);
    // A ordem é a da razão social na collation do banco; aqui só o conjunto importa.
    expect(page.rows.map((r) => r.name).sort()).toEqual([
      "A Ltda",
      "A2 Ltda",
      "C Sem Servico Ltda",
    ]);
    expect(page.rows.map((r) => r.companyId)).not.toContain(I.companyB);
    for (const row of page.rows) expect(row.tracks[0]).not.toHaveProperty("steps");
  });

  it("um fato da empresa A não conclui etapa da A2; PGR em rascunho não conclui", async () => {
    const a = await as(OWNER, (c) => getCompanyTrail(c, I.companyA));
    const a2 = await as(OWNER, (c) => getCompanyTrail(c, X.companyA2));
    expect(status(a.tracks, "pgr.published")).toBe("done");
    expect(status(a.tracks, "pgr.signed")).toBe("done");
    expect(a.pgrId).toBe(I.pgrA);
    // A2 tem PGR, mas em rascunho e sem GES vinculado.
    expect(status(a2.tracks, "pgr.draft")).toBe("done");
    expect(status(a2.tracks, "pgr.ges_linked")).toBe("todo");
    expect(status(a2.tracks, "pgr.signed")).toBe("blocked");
    expect(status(a2.tracks, "pgr.published")).toBe("blocked");
    expect(track(a2.tracks, "pgr").summary?.allDone).toBe(false);
    // A2 não tem função vinculada ao GES (a da A não conta).
    expect(status(a2.tracks, "pgr.ges_roles")).toBe("todo");
    expect(status(a.tracks, "pgr.ges_roles")).toBe("done");
  });

  it("empresa sem módulo: só 'Habilitar' em cada serviço, sem a trilha", async () => {
    const c = await as(OWNER, (cx) => getCompanyTrail(cx, COMPANY_NO_MODULE));
    expect(c.pgrId).toBeNull();
    expect(track(c.tracks, "pgr")).toMatchObject({ state: "not_enabled", summary: null });
    expect(track(c.tracks, "pgr").steps.map((s) => [s.key, s.status])).toEqual([
      ["pgr.enable", "todo"],
    ]);
    expect(track(c.tracks, "medicine").steps.map((s) => s.key)).toEqual(["med.enable"]);
  });

  it("outro tenant → NOT_FOUND na Action e 404 na REST", async () => {
    await expect(as(OWNER, (c) => getCompanyTrail(c, I.companyB))).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const action = await getCompanyTrailAction(I.companyB);
    expect(action).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect((await detail(I.companyB, X.owner, "owner")).status).toBe(404);
    expect((await detail("nao-e-uuid", X.owner, "owner")).status).toBe(404);
  });

  it("colaborador com escopo: só a empresa do escopo; a de fora → 404", async () => {
    const page = await as(SCOPED, (c) => listTrailCompanies(c));
    expect(page.rows.map((r) => r.companyId)).toEqual([I.companyA]);
    expect(page.total).toBe(1);
    await expect(
      as(SCOPED, (c) => getCompanyTrail(c, X.companyA2)),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect((await detail(X.companyA2, X.scoped, "collaborator")).status).toBe(404);
    const a = await as(SCOPED, (c) => getCompanyTrail(c, I.companyA));
    // Só Segurança no escopo: a Medicina fica fora do acesso.
    expect(track(a.tracks, "pgr").state).toBe("active");
    expect(track(a.tracks, "medicine")).toMatchObject({ state: "restricted", steps: [] });
  });

  it("colaborador só da Saúde: o PGR fica fora do acesso, sem etapas nem pgrId", async () => {
    const a = await as(HEALTH, (c) => getCompanyTrail(c, I.companyA));
    expect(track(a.tracks, "pgr")).toMatchObject({ state: "restricted", steps: [] });
    expect(a.pgrId).toBeNull();
    expect(track(a.tracks, "medicine").state).toBe("active");
  });

  it("colaborador: 'Habilitar' fica aguardando o administrador, sem CTA", async () => {
    const legacy = ctx(X.legacy, "collaborator");
    const c = await as(legacy, (cx) => getCompanyTrail(cx, COMPANY_NO_MODULE));
    expect(track(c.tracks, "pgr").steps[0]).toMatchObject({
      status: "waiting",
      cta: null,
    });
  });

  it("a REST espelha a Server Action (lista e detalhe)", async () => {
    const listAction = await listTrailCompaniesAction({ page: 1 });
    const listRest = await listRoute(restRequest("?page=1", X.owner, "owner"));
    expect(listRest.status).toBe(200);
    expect(listAction.ok).toBe(true);
    expect(await listRest.json()).toEqual(
      JSON.parse(JSON.stringify(listAction.ok && listAction.data)),
    );

    const detailAction = await getCompanyTrailAction(I.companyA);
    const detailRest = await detail(I.companyA, X.owner, "owner");
    expect(detailRest.status).toBe(200);
    expect(await detailRest.json()).toEqual(
      JSON.parse(JSON.stringify(detailAction.ok && detailAction.data)),
    );
  });

  it("falha de um grupo (PGR) não zera os outros nem a Medicina", async () => {
    await admin.unsafe("revoke select on public.pgr_ges from app_runtime");
    try {
      const a = await as(OWNER, (c) => getCompanyTrail(c, I.companyA));
      expect(status(a.tracks, "pgr.ges")).toBe("done");
      expect(status(a.tracks, "pgr.draft")).toBe("error");
      expect(status(a.tracks, "pgr.published")).toBe("error");
      expect(track(a.tracks, "pgr").summary?.allDone).toBe(false);
      expect(track(a.tracks, "medicine").state).toBe("active");
    } finally {
      await admin.unsafe("grant select on public.pgr_ges to app_runtime");
    }
  });

  // §17: o catálogo (da empresa ou geral do escritório) só deixa o EPI DISPONÍVEL; a etapa
  // conclui com o EPI associado a um risco da empresa ou entregue a um funcionário dela. Item de
  // máquina não conta (Revisão P4 · P2-1). Seed: o EPI geral A está ligado ao risco A e entregue
  // ao funcionário A (empresa A); a A2 só o tem disponível.
  it("EPI: catálogo só disponibiliza; associar a risco ou entregar conclui; máquina não", async () => {
    const MACHINE_CATEGORY = "11111111-1111-1111-1111-1111111111c5";
    const MACHINE = "11111111-1111-1111-1111-1111111111e5";
    const DELIVERY_A2 = "33333333-3333-3333-3333-3333333333e6";
    await admin`insert into categories (id, org_id, type, name)
      values (${MACHINE_CATEGORY}, 'org_a', 'machine', 'Prensa')`;
    await admin`insert into epi_catalog (id, org_id, type, category_id, name, company_id)
      values (${MACHINE}, 'org_a', 'machine', ${MACHINE_CATEGORY}, 'Prensa 10t', ${X.companyA2})`;
    try {
      const a = await as(OWNER, (c) => getCompanyTrail(c, I.companyA));
      expect(status(a.tracks, "safety.epi")).toBe("done");

      // Catálogo geral + item próprio de máquina: disponível, a etapa segue a fazer e leva aos
      // riscos da empresa (associação).
      const available = await as(OWNER, (c) => getCompanyTrail(c, X.companyA2));
      expect(status(available.tracks, "safety.epi")).toBe("todo");
      expect(
        track(available.tracks, "pgr").steps.find((s) => s.key === "safety.epi")?.cta
          ?.href,
      ).toBe(`/risks?companyId=${X.companyA2}`);

      // Máquina associada a um risco da A2: não conta.
      await admin`insert into epi_risk (org_id, catalog_id, risk_id, neutralization)
        values ('org_a', ${MACHINE}, ${X.riskA2}, 'neutralizes')`;
      const machine = await as(OWNER, (c) => getCompanyTrail(c, X.companyA2));
      expect(status(machine.tracks, "safety.epi")).toBe("todo");

      // EPI associado a um risco da A2 → conclui.
      await admin`insert into epi_risk (org_id, catalog_id, risk_id, neutralization)
        values ('org_a', ${I.epiCatalogA}, ${X.riskA2}, 'neutralizes')`;
      const linked = await as(OWNER, (c) => getCompanyTrail(c, X.companyA2));
      expect(status(linked.tracks, "safety.epi")).toBe("done");

      // Só a entrega a um funcionário da A2 (sem associação) também conclui.
      await admin`delete from epi_risk where risk_id = ${X.riskA2}`;
      await admin`insert into epi_deliveries (id, org_id, employee_id, signature_status)
        values (${DELIVERY_A2}, 'org_a', ${X.employeeA2}, 'pending')`;
      await admin`insert into epi_delivery_items (org_id, delivery_id, catalog_id, quantity)
        values ('org_a', ${DELIVERY_A2}, ${I.epiCatalogA}, 1)`;
      const delivered = await as(OWNER, (c) => getCompanyTrail(c, X.companyA2));
      expect(status(delivered.tracks, "safety.epi")).toBe("done");
    } finally {
      await admin`delete from epi_delivery_items where delivery_id = ${DELIVERY_A2}`;
      await admin`delete from epi_deliveries where id = ${DELIVERY_A2}`;
      await admin`delete from epi_risk where risk_id = ${X.riskA2}`;
      await admin`delete from epi_catalog where category_id = ${MACHINE_CATEGORY}`;
      await admin`delete from categories where id = ${MACHINE_CATEGORY}`;
    }
  });

  // Revisão P4 · Nit-1: plano de ação cancelado não conta (mesmo filtro de OS e inspeção).
  it("plano de ação cancelado não conclui a etapa; o ativo conclui", async () => {
    await admin`insert into action_plans
      (org_id, origin_type, origin_id, what, why, who, "where", how, status)
      values ('org_a', 'risk', ${I.riskA}, 'Ação fictícia', 'Motivo', 'Equipe', 'Obra',
              'Como', 'cancelled')`;
    try {
      const cancelled = await as(OWNER, (c) => getCompanyTrail(c, I.companyA));
      expect(status(cancelled.tracks, "safety.action_plan")).toBe("todo");
      await admin`update action_plans set status = 'planned' where origin_id = ${I.riskA}`;
      const planned = await as(OWNER, (c) => getCompanyTrail(c, I.companyA));
      expect(status(planned.tracks, "safety.action_plan")).toBe("done");
    } finally {
      await admin`delete from action_plans where origin_id = ${I.riskA}`;
    }
  });

  it("recorte Escritório: só o PGR publicado conta como documento disponível", async () => {
    const withPublished = await runAsActor(X.owner, () => getOnboardingFacts("org_a"));
    expect(withPublished.counts.publishedPgrs).toBe(1);
    await admin`update pgr set published_at = null where id = ${I.pgrA}`;
    try {
      const drafts = await runAsActor(X.owner, () => getOnboardingFacts("org_a"));
      expect(drafts.failed).toEqual([]);
      expect(drafts.counts.publishedPgrs).toBe(0);
      expect(drafts.counts.pgrs).toBeGreaterThan(0);
      expect(drafts.counts.members).toBeGreaterThan(1);
    } finally {
      await admin`update pgr set published_at = now() where id = ${I.pgrA}`;
    }
  });
});
