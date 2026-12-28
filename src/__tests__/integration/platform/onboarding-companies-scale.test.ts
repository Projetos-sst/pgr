/**
 * F8 · P4 — desempenho da Trilha por empresa (§3.5, risco "Desempenho"): 200 empresas, cada
 * uma com a cadeia do PGR. Mede o tempo aproximado e conta as consultas que o app manda ao
 * banco (opção `debug` do postgres-js). Sem N+1: o número de consultas da lista é o mesmo com
 * 10 e com 100 empresas por página. Dados fictícios, gerados no banco efêmero.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

const mockQueries = { count: 0 };
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  const real = actual.default ?? actual;
  const wrapped = (url: string, options: Record<string, unknown> = {}) =>
    real(url, {
      ...options,
      debug: () => {
        mockQueries.count += 1;
      },
    });
  Object.assign(wrapped, real);
  return { __esModule: true, default: wrapped };
});

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { runAsActor } from "@/shared/db/session-actor";
import {
  getCompanyTrail,
  listTrailCompanies,
} from "@/shared/server/platform/onboarding-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const N = 200;
const uuid = (block: string, i: number) =>
  `00000000-0000-4000-${block}-${String(i).padStart(12, "0")}`;

async function measure<T>(fn: () => Promise<T>) {
  const before = mockQueries.count;
  const start = performance.now();
  const value = await fn();
  return {
    value,
    ms: Math.round(performance.now() - start),
    queries: mockQueries.count - before,
  };
}

(shouldRun ? describe : describe.skip)("Trilha por empresa — 200 empresas", () => {
  let admin: ReturnType<typeof postgres>;
  const OWNER: TenantContext = {
    userId: X.owner,
    tenantId: "org_a",
    role: "owner",
    plan: "pro",
  };
  const COLLAB: TenantContext = {
    userId: X.legacy,
    tenantId: "org_a",
    role: "collaborator",
    plan: "pro",
  };
  const as = <T>(ctx: TenantContext, fn: () => Promise<T>) => runAsActor(ctx.userId, fn);

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin.unsafe(`
      insert into companies (id, org_id, cnpj, razao_social)
        select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'org_a',
               lpad((90000000000000 + g)::text, 14, '0'), 'Empresa ' || lpad(g::text, 3, '0')
        from generate_series(1, ${N}) g;
      insert into company_modules (org_id, company_id, module, enabled)
        select 'org_a', ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, m, true
        from generate_series(1, ${N}) g cross join (values ('pgr'), ('medicine')) v(m);
      insert into work_units (id, org_id, company_id, name, description)
        select ('00000000-0000-4000-8001-' || lpad(g::text, 12, '0'))::uuid, 'org_a',
               ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'Obra', 'desc'
        from generate_series(1, ${N}) g;
      insert into ges (id, org_id, company_id, work_unit_id, name)
        select ('00000000-0000-4000-8002-' || lpad(g::text, 12, '0'))::uuid, 'org_a',
               ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
               ('00000000-0000-4000-8001-' || lpad(g::text, 12, '0'))::uuid, 'GES'
        from generate_series(1, ${N}) g;
      insert into job_roles (id, org_id, company_id, title)
        select ('00000000-0000-4000-8003-' || lpad(g::text, 12, '0'))::uuid, 'org_a',
               ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'Função'
        from generate_series(1, ${N}) g;
      insert into ges_job_roles (org_id, ges_id, job_role_id, worker_count)
        select 'org_a', ('00000000-0000-4000-8002-' || lpad(g::text, 12, '0'))::uuid,
               ('00000000-0000-4000-8003-' || lpad(g::text, 12, '0'))::uuid, 2
        from generate_series(1, ${N}) g;
      insert into employees (org_id, company_id, full_name, cpf)
        select 'org_a', ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
               'Pessoa Fictícia', lpad((80000000000 + g)::text, 11, '0')
        from generate_series(1, ${N}) g;
      insert into risks (org_id, ges_id, agent_type, description)
        select 'org_a', ('00000000-0000-4000-8002-' || lpad(g::text, 12, '0'))::uuid,
               'physical', 'Ruído'
        from generate_series(1, ${N}) g;
      insert into pgr (id, org_id, company_id, work_unit_id, published_at)
        select ('00000000-0000-4000-8004-' || lpad(g::text, 12, '0'))::uuid, 'org_a',
               ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
               ('00000000-0000-4000-8001-' || lpad(g::text, 12, '0'))::uuid,
               case when g % 2 = 0 then now() end
        from generate_series(1, ${N}) g;
      insert into pgr_ges (org_id, pgr_id, ges_id)
        select 'org_a', ('00000000-0000-4000-8004-' || lpad(g::text, 12, '0'))::uuid,
               ('00000000-0000-4000-8002-' || lpad(g::text, 12, '0'))::uuid
        from generate_series(1, ${N}) g;
      analyze;
    `);
  });

  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  it("lista: número de consultas constante (10 × 100 por página), sem N+1", async () => {
    // Aquecimento (conexão e planos), fora da medição.
    await as(OWNER, () => listTrailCompanies(OWNER, { pageSize: 10 }));

    const small = await measure(() =>
      as(OWNER, () => listTrailCompanies(OWNER, { pageSize: 10 })),
    );
    const page1 = await measure(() =>
      as(OWNER, () => listTrailCompanies(OWNER, { page: 1, pageSize: 100 })),
    );
    const page2 = await measure(() =>
      as(OWNER, () => listTrailCompanies(OWNER, { page: 2, pageSize: 100 })),
    );
    const collab = await measure(() =>
      as(COLLAB, () => listTrailCompanies(COLLAB, { page: 1, pageSize: 100 })),
    );

    expect(page1.value.total).toBe(N + 2);
    expect(page1.value.rows).toHaveLength(100);
    expect(page2.value.rows).toHaveLength(100);
    expect(page1.queries).toBe(small.queries);
    expect(page2.queries).toBe(small.queries);
    // Colaborador: + a leitura do próprio escopo (um grupo a mais), ainda constante.
    expect(collab.queries).toBeLessThanOrEqual(small.queries + 3);
    // Os PGRs publicados (empresas pares) concluem; os rascunhos não.
    const byName = new Map(page1.value.rows.map((r) => [r.name, r]));
    expect(byName.get("Empresa 002")?.tracks[0]?.summary?.allDone).toBe(true);
    expect(byName.get("Empresa 001")?.tracks[0]?.summary?.allDone).toBe(false);
    // Folga larga: o alvo é não crescer com N, não um número exato de milissegundos.
    expect(page1.ms).toBeLessThan(5000);

    console.log(
      `P4-MEDIDA lista: 10/pág ${small.queries} consultas ${small.ms} ms · ` +
        `100/pág (pág. 1) ${page1.queries} consultas ${page1.ms} ms · ` +
        `100/pág (pág. 2) ${page2.queries} consultas ${page2.ms} ms · ` +
        `colaborador 100/pág ${collab.queries} consultas ${collab.ms} ms`,
    );
  });

  it("detalhe de uma empresa entre 200: consultas constantes", async () => {
    const id = uuid("8000", 150);
    const first = await measure(() => as(OWNER, () => getCompanyTrail(OWNER, id)));
    const other = await measure(() =>
      as(OWNER, () => getCompanyTrail(OWNER, uuid("8000", 7))),
    );
    expect(first.value.tracks[0]?.summary?.allDone).toBe(true);
    expect(other.value.tracks[0]?.summary?.allDone).toBe(false);
    expect(other.queries).toBe(first.queries);
    expect(first.ms).toBeLessThan(5000);
    console.log(
      `P4-MEDIDA detalhe: ${first.queries} consultas ${first.ms} ms (empresa 150) · ` +
        `${other.queries} consultas ${other.ms} ms (empresa 7)`,
    );
  });
});
