/**
 * Pendências (F8 · P9) contra Postgres efêmero, pelo papel de runtime: contagens por tenant e
 * pelo escopo do colaborador (`*_actor_scope`); "Minhas" só do próprio usuário (`ctx.userId`);
 * as pendências falsas de antes não contam (PGR em rascunho, PGR substituído); um provedor com
 * falha vira erro só nele (savepoint); `client` → 403 na REST e FORBIDDEN na Action; a REST
 * espelha a Action. Grupos legados (top 5) mantidos. M4: provedores da Medicina (contagem igual
 * à dos grupos legados; área `health`, exceto a comunicação ao PGR, que é das duas). Dados
 * fictícios.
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

import { GET } from "@/app/api/v1/pending-items/route";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { ForbiddenError } from "@/shared/auth/errors";
import { runAsActor } from "@/shared/db/session-actor";
import type { PendingProviderView } from "@/shared/domains/platform/pending-providers";
import {
  getPendingItemsAction,
  getPendingOverviewAction,
} from "@/shared/server/actions/platform/pending-items";
import {
  getPendingItems,
  getPendingOverview,
} from "@/shared/server/platform/pending-items-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const COMPANY_NO_SERVICE = "44444444-4444-4444-4444-444444444444";
const PGR_WU2_NEW = "11111111-1111-1111-1111-1111111111e1";
const PGR_A_OLD_NO_VALIDITY = "11111111-1111-1111-1111-1111111111e5";
const COMPANY_INACTIVE = "55555555-5555-5555-5555-555555555555";
const TRAINING_A = "11111111-1111-1111-1111-1111111111e2";
const CATALOG_CA = "11111111-1111-1111-1111-1111111111e3";
const OS_A = "11111111-1111-1111-1111-1111111111e4";
const DOCTOR = "11111111-1111-1111-1111-1111111111e6";
const HEALTH_KEYS = [
  "cat_notices_pending",
  "custody_transfers_pending",
  "immunization_pending",
  "risk_change_exams_pending",
];
const MEDICAL_KEYS = ["medical_communications_open", ...HEALTH_KEYS];

function ctx(userId: string, role: string, tenantId = "org_a"): TenantContext {
  return { userId, tenantId, role, plan: "pro" };
}
const as = <T>(c: TenantContext, fn: (c: TenantContext) => Promise<T>) =>
  runAsActor(c.userId, () => fn(c));

const OWNER = ctx(X.owner, "owner");
const LEGACY = ctx(X.legacy, "collaborator"); // colaborador sem escopo: vê o tenant todo
const SCOPED = ctx(X.scoped, "org:member"); // só a empresa A2, área Segurança
const HEALTH = ctx(X.healthOnly, "collaborator"); // só a empresa A, área Medicina
const ADMIN2 = ctx(X.clerkAdmin, "org:admin");

const byKey = (providers: PendingProviderView[]) =>
  Object.fromEntries(providers.map((p) => [p.key, p]));
const countOf = (providers: PendingProviderView[], key: string) =>
  byKey(providers)[key]?.count;

function restRequest(userId: string, role: string, tenant = "org_a") {
  return new NextRequest("http://localhost/api/v1/pending-items", {
    headers: { "x-dev-tenant": tenant, "x-dev-user": userId, "x-dev-role": role },
  });
}

(shouldRun ? describe : describe.skip)("Pendências — provedores reais (F8 · P9)", () => {
  let admin: ReturnType<typeof postgres>;
  const oldEnv = { ...process.env };

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.scoped}, ${X.companyA2}, null, 'safety', ${X.owner}),
      ('org_a', ${X.healthOnly}, ${I.companyA}, null, 'health', ${X.owner})`;

    // PGR: A/WU A publicado e vencido; A2 publicado a vencer em 10 dias; A/empresa toda em
    // RASCUNHO com validade passada (não conta); A/WU A-2 publicado vencido, mas SUBSTITUÍDO por
    // um publicado vigente na mesma empresa e obra (não conta). org_b: publicado e vencido.
    // A/WU A também tem um PGR ANTIGO publicado sem validade: o vigente é o publicado por último.
    await admin.unsafe(`
      update public.pgr set published_at = now(), valid_until = '2020-01-01'
        where id in ('${I.pgrA}', '${I.pgrB}');
      update public.pgr set published_at = now() - interval '30 days', valid_until = '2020-01-01'
        where id = '${X.pgrA_workUnit2}';
      insert into public.pgr (id, org_id, company_id, work_unit_id, valid_until, published_at)
        values ('${PGR_A_OLD_NO_VALIDITY}', 'org_a', '${I.companyA}', '${I.workUnitA}', null,
                now() - interval '60 days');
      update public.pgr set published_at = now(), valid_until = current_date + 10
        where id = '${X.pgrA2}';
      update public.pgr set published_at = null, valid_until = '2020-01-01'
        where id = '${X.pgrA_companyWide}';
      insert into public.pgr (id, org_id, company_id, work_unit_id, valid_until, published_at)
        values ('${PGR_WU2_NEW}', 'org_a', '${I.companyA}', '${X.workUnitA_2}', '2099-12-31', now());
    `);

    // Medidas de controle em atraso: uma na empresa A, uma na A2; org_b em atraso também.
    await admin.unsafe(`
      update public.control_measures set applicable = true, action_deadline = '2020-01-01'
        where id in ('${I.controlMeasureA}', '${I.controlMeasureB}');
      insert into public.control_measures (org_id, risk_id, control_level, applicable, action_deadline)
        values ('org_a', '${X.riskA2}', 'ppe', true, '2020-01-01');
    `);

    // Treinamentos: A vencido (o último registro); A2 a vencer. Um registro antigo vencido de A
    // reciclado depois não conta (só o último registro do par).
    await admin.unsafe(`
      insert into public.training_catalog (id, org_id, number, name, workload_hours, periodicity)
        values ('${TRAINING_A}', 'org_a', 1, 'NR-35', 8, 'annual');
      insert into public.training_records (org_id, employee_id, training_id, completed_at, valid_until) values
        ('org_a', '${I.employeeA}', '${TRAINING_A}', '2018-01-01', '2019-01-01'),
        ('org_a', '${I.employeeA}', '${TRAINING_A}', '2019-01-01', '2020-01-01'),
        ('org_a', '${X.employeeA2}', '${TRAINING_A}', current_date - 300, current_date + 5);
    `);

    // EPI: estoque A abaixo do mínimo; outro item com saldo e CA vencido. A devolução pendente
    // (EPI em uso) do seed NÃO é pendência.
    await admin.unsafe(`
      update public.epi_stock set balance = 0 where id = '${I.epiStockA}';
      insert into public.epi_catalog (id, org_id, type, category_id, name, ca, ca_valid_until)
        values ('${CATALOG_CA}', 'org_a', 'epi', '${I.categoryA}', 'Luva', '999', '2020-01-01');
      insert into public.epi_stock (org_id, catalog_id, balance, min_quantity)
        values ('org_a', '${CATALOG_CA}', 5, 1);
    `);

    // Assinaturas abertas: PGR A (a última solicitação aberta) e uma OS; PGR B expirada.
    await admin.unsafe(`
      insert into public.service_orders (id, org_id, number, title, opened_at)
        values ('${OS_A}', 'org_a', 1, 'OS teste', current_date);
      insert into public.signature_requests
        (org_id, target_type, target_id, token_hash, payload, status, expires_at) values
        ('org_a', 'pgr', '${I.pgrA}', 'p9-pgr-a', '{}'::jsonb, 'pending', now() + interval '1 day'),
        ('org_a', 'service_order', '${OS_A}', 'p9-os-a', '{}'::jsonb, 'pending', now() + interval '1 day'),
        ('org_b', 'pgr', '${I.pgrB}', 'p9-pgr-b', '{}'::jsonb, 'pending', now() - interval '1 day');
    `);

    // Revisão: PGR A designado ao colaborador LEGACY (em vigor). PGR A2 designado e revogado.
    // PGR A/empresa toda: designado ao LEGACY e depois redesignado ao admin do Clerk.
    for (const pgrId of [I.pgrA, X.pgrA2, X.pgrA_companyWide]) {
      await admin`insert into pgr_document_approvals (org_id, pgr_id, kind, actor, reason)
        values ('org_a', ${pgrId}, 'required', ${X.owner}, 'exigida')`;
    }
    const assign = async (pgrId: string, reviewer: string) => {
      const [row] = await admin<{ id: string }[]>`insert into pgr_document_approvals
        (org_id, pgr_id, kind, author_user_id, reviewer_user_id, reviewer_identity, actor, reason)
        values ('org_a', ${pgrId}, 'assigned', 'autor', ${reviewer}, '{}'::jsonb, ${X.owner}, 'designa')
        returning id`;
      return row.id;
    };
    await assign(I.pgrA, X.legacy);
    const revoked = await assign(X.pgrA2, X.legacy);
    await admin`insert into pgr_document_approvals
      (org_id, pgr_id, kind, assignment_id, actor, reason)
      values ('org_a', ${X.pgrA2}, 'revoked', ${revoked}, ${X.owner}, 'revoga')`;
    await assign(X.pgrA_companyWide, X.legacy);
    await assign(X.pgrA_companyWide, X.clerkAdmin);

    // M4 — Medicina: uma CAT indicada sem desfecho na empresa A e outra na A2 (as duas com
    // Medicina), e uma comunicação ao PGR em aberto na A2. A2 é a empresa do colaborador só de
    // Segurança: ele é da equipe do PGR (vê a comunicação), não da Medicina (não vê a CAT).
    await admin`insert into medicos (id, org_id, name, crm, profession, status)
      values (${DOCTOR}, 'org_a', 'Dra. Ficticia M4', '93001', 'physician', 'active')`;
    await admin.unsafe(`
      insert into public.medical_cat_notices
        (org_id, company_id, employee_id, health_exam_id, nature, event_on, leave_recommended,
         social_security_referral_recommended, authored_by_medico_id, created_by) values
        ('org_a', '${I.companyA}', '${I.employeeA}', '${X.examA}', 'work_accident',
         '2026-01-02', false, false, '${DOCTOR}', 'medico-m4'),
        ('org_a', '${X.companyA2}', '${X.employeeA2}', '${X.examA2}', 'occupational_disease',
         '2026-01-02', false, false, '${DOCTOR}', 'medico-m4');
      insert into public.medical_pgr_communications
        (org_id, company_id, basis, scope_kind, ges_id, scope_label, subject, description,
         destination, authored_by_medico_id, created_by) values
        ('org_a', '${X.companyA2}', 'other', 'ges', '${X.gesA2}', 'GES A2', 'Assunto M4 ficticio',
         'Descricao ficticia da comunicacao M4 ao PGR.', 'internal_pgr', '${DOCTOR}', 'medico-m4');
    `);

    // Empresa sem nenhum serviço (nasce assim desde o NOB-100).
    await admin`insert into companies (id, org_id, cnpj, razao_social)
      values (${COMPANY_NO_SERVICE}, 'org_a', '44555666000177', 'Sem Servico Ltda')`;
    // Empresa INATIVA sem serviço: não há o que habilitar.
    await admin`insert into companies (id, org_id, cnpj, razao_social, status)
      values (${COMPANY_INACTIVE}, 'org_a', '55666777000188', 'Inativa Ltda', 'inactive')`;

    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  afterAll(async () => {
    process.env = oldEnv;
    await admin?.end({ timeout: 5 });
  });

  beforeEach(() => mockStaff.mockResolvedValue(OWNER));

  it("owner: contagens reais do tenant, sem as pendências falsas de antes", async () => {
    const { providers } = await as(OWNER, getPendingOverview);
    const p = byKey(providers);
    // 2 escopos de PGR: A/WU A vencido + A2 a vencer. Rascunho e substituído não contam.
    expect(p.pgr_validity).toMatchObject({ status: "ok", count: 2, overdue: 1 });
    expect(p.controls_overdue).toMatchObject({ status: "ok", count: 2 });
    // Último registro por par: A vencido (o antigo não soma), A2 a vencer.
    expect(p.trainings_validity).toMatchObject({ status: "ok", count: 2, overdue: 1 });
    expect(p.epi_low_stock).toMatchObject({ status: "ok", count: 1 });
    expect(p.epi_ca_validity).toMatchObject({ status: "ok", count: 1, overdue: 1 });
    expect(p.pgr_signatures_pending).toMatchObject({ status: "ok", count: 1 });
    expect(p.service_order_signatures_pending).toMatchObject({ status: "ok", count: 1 });
    expect(p.companies_without_service).toMatchObject({ status: "ok", count: 1 });
    // A revisão é de outra pessoa: o owner não a vê como "minha".
    expect(p.pgr_reviews_assigned).toMatchObject({ status: "ok", count: 0 });
    // EPI em uso (devolução sem prazo) deixou de ser pendência.
    expect(providers.map((x) => x.key)).not.toContain("epis_pending_return");
  });

  it("PGR vigente = o publicado por último: o antigo sem validade não esconde o novo vencido", async () => {
    const { providers } = await as(OWNER, getPendingOverview);
    expect(byKey(providers).pgr_validity).toMatchObject({ count: 2, overdue: 1 });
    const legacy = await as(OWNER, getPendingItems);
    expect(legacy.pgrsExpired.map((r) => r.id)).toEqual([I.pgrA]);
  });

  it("empresa inativa não conta como 'sem serviço'", async () => {
    const { providers } = await as(OWNER, getPendingOverview);
    expect(byKey(providers).companies_without_service).toMatchObject({ count: 1 });
  });

  it("outro tenant não soma nada do org_a (e vice-versa)", async () => {
    const b = ctx("owner-b", "owner", "org_b");
    const { providers } = await as(b, getPendingOverview);
    expect(countOf(providers, "pgr_validity")).toBe(1);
    expect(countOf(providers, "controls_overdue")).toBe(1);
    expect(countOf(providers, "trainings_validity")).toBe(0);
    expect(countOf(providers, "epi_low_stock")).toBe(0);
    // A solicitação de org_b expirou: não é assinatura pendente.
    expect(countOf(providers, "pgr_signatures_pending")).toBe(0);
    expect(countOf(providers, "service_order_signatures_pending")).toBe(0);
  });

  it("colaborador com escopo conta só a empresa dele (policies *_actor_scope)", async () => {
    const { providers } = await as(SCOPED, getPendingOverview);
    const p = byKey(providers);
    expect(p.pgr_validity).toMatchObject({ count: 1, overdue: 0 });
    expect(p.controls_overdue).toMatchObject({ count: 1 });
    expect(p.trainings_validity).toMatchObject({ count: 1, overdue: 0 });
    // O PGR com assinatura aberta é da empresa A: fora do escopo.
    expect(p.pgr_signatures_pending).toMatchObject({ count: 0 });
    // Só o owner habilita serviço: o provedor nem aparece para o colaborador.
    expect(p.companies_without_service).toBeUndefined();
  });

  it("colaborador só de Medicina não recebe os prazos de Segurança (escopo por área)", async () => {
    const { providers } = await as(HEALTH, getPendingOverview);
    // M4: recebe os da Medicina (área dele) e a revisão designada; nada de Segurança.
    expect(providers.map((x) => x.key)).toEqual([
      "pgr_reviews_assigned",
      ...MEDICAL_KEYS,
    ]);
  });

  it("M4: Medicina conta por tenant e escopo; destino direto quando o alvo é um só", async () => {
    const owner = byKey((await as(OWNER, getPendingOverview)).providers);
    for (const key of MEDICAL_KEYS) expect(owner[key]).toMatchObject({ status: "ok" });
    // Duas CATs (A e A2), dois trabalhadores: destino é o painel da Medicina.
    expect(owner.cat_notices_pending).toMatchObject({
      audience: "org",
      count: 2,
      overdue: 0,
      severity: "medium",
      href: "/medicine",
      label: "2 indicações de CAT sem desfecho",
    });
    // Uma comunicação, uma empresa: direto às comunicações dela.
    expect(owner.medical_communications_open).toMatchObject({
      count: 1,
      href: `/companies/${X.companyA2}/pgr-communications`,
      label: "1 comunicação em aberto",
    });
    expect(owner.immunization_pending).toMatchObject({ count: 0, severity: null });
    expect(owner.risk_change_exams_pending).toMatchObject({ count: 0 });
    expect(owner.custody_transfers_pending).toMatchObject({ count: 0 });
    // O colaborador só de Medicina da empresa A conta só a CAT da A (vai direto à ficha) e não
    // conta a comunicação da A2 (fora do escopo).
    const health = byKey((await as(HEALTH, getPendingOverview)).providers);
    expect(health.cat_notices_pending).toMatchObject({
      count: 1,
      href: `/employees/${I.employeeA}`,
    });
    expect(health.medical_communications_open).toMatchObject({ count: 0 });
    // Outro tenant: nada do org_a.
    const b = byKey(
      (await as(ctx("owner-b", "owner", "org_b"), getPendingOverview)).providers,
    );
    for (const key of MEDICAL_KEYS)
      expect(b[key]).toMatchObject({ status: "ok", count: 0 });
  });

  it("M4: colaborador só de Segurança — nada da Medicina, exceto a comunicação ao PGR", async () => {
    const p = byKey((await as(SCOPED, getPendingOverview)).providers);
    for (const key of HEALTH_KEYS) expect(p[key]).toBeUndefined();
    // Ele é da equipe do PGR da A2: é quem dá ciência e responde.
    expect(p.medical_communications_open).toMatchObject({ status: "ok", count: 1 });
    // Os grupos legados concordam: a RLS de `company_modules` esconde dele a linha `medicine`
    // (só visível com a área `health`), então a CAT da A2 — empresa do escopo dele — não aparece
    // nem com o nome do trabalhador; a comunicação, sim (Medicina OU PGR).
    const view = await as(SCOPED, getPendingItems);
    expect(view).toMatchObject({
      catNoticesPending: [],
      catNoticesPendingTotal: 0,
      medicalCommunicationsOpenTotal: 1,
    });
    expect(JSON.stringify(view)).not.toContain("Func A2");
    // Quem tem a área (colaborador sem escopo) segue recebendo os grupos médicos de antes, com a
    // mesma contagem do provedor.
    const legacy = await as(LEGACY, getPendingItems);
    expect(legacy.catNoticesPendingTotal).toBe(2);
    expect(byKey(legacy.providers).cat_notices_pending).toMatchObject({ count: 2 });
    expect(legacy.catNoticesPending.map((r) => r.href).sort()).toEqual(
      [`/employees/${I.employeeA}`, `/employees/${X.employeeA2}`].sort(),
    );
  });

  it("M4: falha de um provedor da Medicina vira erro só nele, nunca 0", async () => {
    await admin.unsafe("revoke select on public.medical_cat_notices from app_runtime");
    try {
      const p = byKey((await as(OWNER, getPendingOverview)).providers);
      expect(p.cat_notices_pending).toMatchObject({
        status: "error",
        count: null,
        overdue: null,
        href: null,
      });
      expect(p.medical_communications_open).toMatchObject({ status: "ok", count: 1 });
      expect(p.immunization_pending).toMatchObject({ status: "ok" });
      expect(p.pgr_validity).toMatchObject({ status: "ok", count: 2 });
      // A REST não devolve grupo médico vazio falso: falha como os outros grupos legados.
      await expect(as(OWNER, getPendingItems)).rejects.toThrow();
      // Quem não vê o provedor nem o lê: a página do colaborador só de Segurança segue inteira.
      const scoped = (await as(SCOPED, getPendingOverview)).providers;
      expect(scoped.every((x) => x.status === "ok")).toBe(true);
    } finally {
      await admin.unsafe("grant select on public.medical_cat_notices to app_runtime");
    }
  });

  it("'Minhas' é só de quem pede: a revisão em vigor é do LEGACY; a redesignada é do admin", async () => {
    const legacy = byKey((await as(LEGACY, getPendingOverview)).providers);
    expect(legacy.pgr_reviews_assigned).toMatchObject({ count: 1, audience: "mine" });
    const admin2 = byKey((await as(ADMIN2, getPendingOverview)).providers);
    expect(admin2.pgr_reviews_assigned).toMatchObject({ count: 1 });
    const owner = byKey((await as(OWNER, getPendingOverview)).providers);
    expect(owner.pgr_reviews_assigned).toMatchObject({ count: 0 });
  });

  it("grupos legados mantidos, com as mesmas regras dos provedores", async () => {
    const view = await as(OWNER, getPendingItems);
    expect(view.pgrsExpired.map((r) => r.href)).toEqual([`/pgr/${I.pgrA}`]);
    expect(view.pgrsExpired[0]).toMatchObject({ secondary: "Venceu em 2020-01-01" });
    expect(view.controlsOverdue).toHaveLength(2);
    expect(view.episLowStock.map((r) => r.id)).toEqual([I.epiStockA]);
    expect(view.providers.length).toBeGreaterThan(0);
  });

  it("um provedor com falha vira erro só nele; os outros seguem (savepoint)", async () => {
    await admin.unsafe("revoke select on public.epi_stock from app_runtime");
    try {
      const { providers } = await as(OWNER, getPendingOverview);
      const p = byKey(providers);
      expect(p.epi_low_stock).toMatchObject({ status: "error", count: null });
      expect(p.epi_ca_validity).toMatchObject({ status: "error", count: null });
      expect(p.pgr_validity).toMatchObject({ status: "ok", count: 2 });
      expect(p.companies_without_service).toMatchObject({ status: "ok", count: 1 });
      // A Action da página segue respondendo; os grupos legados (REST) falham como antes,
      // em vez de devolver lista vazia falsa.
      const action = await getPendingOverviewAction();
      expect(action.ok).toBe(true);
      await expect(as(OWNER, getPendingItems)).rejects.toThrow();
    } finally {
      await admin.unsafe("grant select on public.epi_stock to app_runtime");
    }
  });

  it("a REST espelha a Action (mesmo núcleo) e `providers[]` é a mesma lista da página", async () => {
    mockStaff.mockResolvedValue(LEGACY);
    const action = await getPendingItemsAction();
    const overview = await getPendingOverviewAction();
    const res = await GET(restRequest(X.legacy, "collaborator"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(action.ok && overview.ok).toBe(true);
    if (!action.ok || !overview.ok) return;
    expect(body).toEqual(JSON.parse(JSON.stringify(action.data)));
    expect(body.providers).toEqual(overview.data.providers);
    // Contrato antigo intacto: os três grupos continuam lá.
    expect(Object.keys(body)).toEqual(
      expect.arrayContaining([
        "pgrsExpired",
        "controlsOverdue",
        "episLowStock",
        "providers",
      ]),
    );
  });

  it("client → 403 na REST e FORBIDDEN na Action, sem ler nada", async () => {
    const res = await GET(restRequest(X.representative, "client"));
    expect(res.status).toBe(403);
    mockStaff.mockRejectedValue(new ForbiddenError());
    const action = await getPendingOverviewAction();
    expect(action).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("payload só com existência, estado e contagem: nenhum nome de pessoa ou empresa", async () => {
    const { providers } = await as(OWNER, getPendingOverview);
    const text = JSON.stringify(providers);
    for (const name of [
      "A Ltda",
      "A2 Ltda",
      "Sem Servico",
      "Func A",
      "Luva",
      "Capacete",
      "Dra. Ficticia",
      "Acidente",
      "Assunto M4",
      "Descricao ficticia",
    ])
      expect(text).not.toContain(name);
  });
});
