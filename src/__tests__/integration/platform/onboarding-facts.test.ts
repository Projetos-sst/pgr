/**
 * F8 · P2 — fatos da Trilha (recorte Escritório) contra Postgres efêmero, pelo papel de
 * runtime: as contagens novas (serviços habilitados), o isolamento entre tenants, o escopo
 * do colaborador (policies `*_actor_scope`, inclusive a de área em `company_modules`) e a
 * falha isolada de um grupo de fatos (savepoint), que não zera os outros. O núcleo da
 * Server Action e da REST (`getOnboardingProgress`) é o mesmo, então os dois espelham.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getOnboardingFacts } from "@/shared/db/repositories/dashboard";
import { runAsActor } from "@/shared/db/session-actor";
import { getOnboardingProgress } from "@/shared/server/platform/onboarding-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

(shouldRun ? describe : describe.skip)("Trilha — fatos do recorte Escritório", () => {
  let admin: ReturnType<typeof postgres>;

  async function adminCount(query: string): Promise<number> {
    const [row] = await admin.unsafe(query);
    return Number(row!.n);
  }

  function ctx(userId: string, role: string, tenantId = "org_a"): TenantContext {
    return { userId, tenantId, role, plan: "pro" };
  }

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.scoped}, ${I.companyA}, null, 'safety', ${X.owner}),
      ('org_a', ${X.healthOnly}, ${I.companyA}, null, 'health', ${X.owner})`;
  });

  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  it("administrador: conta tudo do próprio tenant, inclusive os serviços habilitados", async () => {
    const facts = await runAsActor(X.owner, () => getOnboardingFacts("org_a"));
    expect(facts.failed).toEqual([]);
    expect(facts.scopeAreas).toBeNull();
    expect(facts.counts).toMatchObject({
      companies: await adminCount(
        "select count(*) n from companies where org_id = 'org_a'",
      ),
      enabledServices: await adminCount(
        "select count(*) n from company_modules where org_id = 'org_a' and enabled",
      ),
      workUnits: await adminCount(
        "select count(*) n from work_units where org_id = 'org_a'",
      ),
    });
    expect(facts.counts.enabledServices).toBe(4);
  });

  it("revisão Nit-1: conta à parte as empresas com o serviço PGR, respeitando o escopo de área", async () => {
    const owner = await runAsActor(X.owner, () => getOnboardingFacts("org_a"));
    expect(owner.counts.pgrEnabledCompanies).toBe(
      await adminCount(
        "select count(*) n from company_modules where org_id = 'org_a' and module = 'pgr' and enabled",
      ),
    );
    expect(owner.counts.pgrEnabledCompanies).toBe(2);
    const health = await runAsActor(X.healthOnly, () =>
      getOnboardingFacts("org_a", X.healthOnly),
    );
    expect(health.counts).toMatchObject({ enabledServices: 1, pgrEnabledCompanies: 0 });
  });

  it("isolamento entre tenants: org_b não vê nada de org_a e vice-versa", async () => {
    const b = await getOnboardingFacts("org_b");
    expect(b.counts).toMatchObject({
      companies: 1,
      enabledServices: await adminCount(
        "select count(*) n from company_modules where org_id = 'org_b' and enabled",
      ),
    });
    expect(b.counts.enabledServices).toBe(2);
  });

  it("serviço desabilitado não conta", async () => {
    await admin`update company_modules set enabled = false
      where org_id = 'org_b' and module = 'medicine'`;
    try {
      expect((await getOnboardingFacts("org_b")).counts.enabledServices).toBe(1);
    } finally {
      await admin`update company_modules set enabled = true
        where org_id = 'org_b' and module = 'medicine'`;
    }
  });

  it("colaborador com escopo de Segurança: só a empresa e o serviço PGR do escopo", async () => {
    const facts = await runAsActor(X.scoped, () => getOnboardingFacts("org_a", X.scoped));
    expect(facts.failed).toEqual([]);
    expect(facts.counts).toMatchObject({ companies: 1, enabledServices: 1 });
    expect(facts.scopeAreas).toEqual(["safety"]);
  });

  it("colaborador só da Saúde: vê o serviço de Medicina; PGR e riscos ficam fora do acesso", async () => {
    const progress = await runAsActor(X.healthOnly, () =>
      getOnboardingProgress(ctx(X.healthOnly, "collaborator")),
    );
    const status = (key: string) =>
      [...progress.steps, ...progress.bonusSteps].find((s) => s.key === key)?.status;
    expect(status("companies")).toBe("done");
    expect(status("service_enabled")).toBe("done");
    expect(status("risks")).toBe("restricted");
    expect(status("pgrs")).toBe("restricted");
    expect(status("serviceOrders")).toBe("restricted");
  });

  it("colaborador sem escopo: vê tudo do tenant, como antes", async () => {
    const facts = await runAsActor(X.legacy, () => getOnboardingFacts("org_a", X.legacy));
    expect(facts.scopeAreas).toEqual([]);
    expect(facts.counts.enabledServices).toBe(4);
  });

  it("CTA por papel no mesmo tenant: administrador habilita, colaborador aguarda", async () => {
    await admin`update company_modules set enabled = false where org_id = 'org_a'`;
    try {
      const owner = await runAsActor(X.owner, () =>
        getOnboardingProgress(ctx(X.owner, "owner")),
      );
      const member = await runAsActor(X.legacy, () =>
        getOnboardingProgress(ctx(X.legacy, "collaborator")),
      );
      const service = (p: typeof owner) =>
        p.steps.find((s) => s.key === "service_enabled")!;
      expect(service(owner)).toMatchObject({
        status: "todo",
        cta: { href: "/companies?onboarding=1" },
      });
      expect(service(member)).toMatchObject({
        status: "waiting",
        reason: "Aguardando o administrador do escritório",
        cta: null,
      });
    } finally {
      await admin`update company_modules set enabled = true where org_id = 'org_a'`;
    }
  });

  it("falha de um grupo (sem permissão no catálogo de EPI) não zera os outros", async () => {
    await admin.unsafe("revoke select on public.epi_catalog from app_runtime");
    try {
      const facts = await runAsActor(X.owner, () => getOnboardingFacts("org_a"));
      expect(facts.failed).toEqual(["modules"]);
      expect(facts.counts.epiCatalogItems).toBeUndefined();
      expect(facts.counts.companies).toBe(2);
      expect(facts.counts.enabledServices).toBe(4);

      const progress = await runAsActor(X.owner, () =>
        getOnboardingProgress(ctx(X.owner, "owner")),
      );
      expect(progress.bonusSteps.map((s) => s.status)).toEqual(["error", "error"]);
      expect(progress.steps.find((s) => s.key === "companies")?.status).toBe("done");
    } finally {
      await admin.unsafe("grant select on public.epi_catalog to app_runtime");
    }
  });
});
