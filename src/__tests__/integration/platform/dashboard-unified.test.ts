/**
 * §17 — indicadores unificados: o dashboard lê as MESMAS fontes da tela Pendências (provedores,
 * mesmo plano por papel e área, mesmas consultas) e os KPIs da Trilha. Para o mesmo tenant e o
 * mesmo ator, o número do card é o da tela. O colaborador só conta o que vê (escopo de empresa e
 * área). Mede também os comandos SQL do dashboard (opção `debug` do postgres-js): antes da §17,
 * na base `d33b603b`, `getDashboardSummary` emitia 24 comandos (2 transações: o resumo e o
 * resumo de treinamentos). Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

const mockQueries = { text: [] as string[] };
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  const real = actual.default ?? actual;
  const wrapped = (url: string, options: Record<string, unknown> = {}) =>
    real(url, {
      ...options,
      debug: (_connection: number, query: string) => {
        mockQueries.text.push(query);
      },
    });
  Object.assign(wrapped, real);
  return { __esModule: true, default: wrapped };
});

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getOnboardingFacts } from "@/shared/db/repositories/dashboard";
import { runAsActor } from "@/shared/db/session-actor";
import type { DashboardSummary } from "@/shared/domains/platform/dashboard";
import type { PendingProviderView } from "@/shared/domains/platform/pending-providers";
import { getDashboardSummary } from "@/shared/server/platform/dashboard-core";
import { getPendingOverview } from "@/shared/server/platform/pending-items-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

/** Comandos do dashboard na base `d33b603b` (medido com este mesmo contador). */
const QUERIES_BEFORE = 24;

const OWNER: TenantContext = {
  userId: X.owner,
  tenantId: "org_a",
  role: "owner",
  plan: "pro",
};
/** Colaborador só da Segurança da empresa A2. */
const SCOPED: TenantContext = { ...OWNER, userId: X.scoped, role: "collaborator" };
/** Colaborador só da Saúde da empresa A: não vê nenhum provedor de Segurança. */
const HEALTH: TenantContext = { ...OWNER, userId: X.healthOnly, role: "collaborator" };

const TRAINING = "33333333-3333-3333-3333-3333333333e1";
const CA_CATALOG = "33333333-3333-3333-3333-3333333333e2";
const CA_STOCK = "33333333-3333-3333-3333-3333333333e3";

async function measured<T>(ctx: TenantContext, fn: () => Promise<T>) {
  mockQueries.text = [];
  const value = await runAsActor(ctx.userId, fn);
  return { value, queries: mockQueries.text.length };
}

/** O número que a tela Pendências mostra para cada campo do dashboard. */
function fromPendingScreen(providers: readonly PendingProviderView[]) {
  const view = (key: string) => providers.find((p) => p.key === key);
  const count = (key: string) => view(key)?.count ?? null;
  const overdue = (key: string) => view(key)?.overdue ?? null;
  const dueSoon = (key: string) => {
    const v = view(key);
    return v?.count == null || v.overdue == null ? null : v.count - v.overdue;
  };
  return {
    pgrsExpired: overdue("pgr_validity"),
    controlsOverdue: count("controls_overdue"),
    episLowStock: count("epi_low_stock"),
    trainingsExpired: overdue("trainings_validity"),
    trainingsDueSoon: dueSoon("trainings_validity"),
    episCaExpired: overdue("epi_ca_validity"),
    episCaDueSoon: dueSoon("epi_ca_validity"),
  };
}

function dashboardNumbers(s: DashboardSummary) {
  const { episPendingReturn: _ignored, ...shared } = s.pending;
  return shared;
}

(shouldRun ? describe : describe.skip)(
  "Dashboard × Pendências — mesmas fontes (§17)",
  () => {
    let admin: ReturnType<typeof postgres>;

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
      await seedPgrBase(admin);
      await seedAccessScopeFixtures(admin);
      await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.scoped}, ${X.companyA2}, null, 'safety', ${X.owner}),
      ('org_a', ${X.healthOnly}, ${I.companyA}, null, 'health', ${X.owner})`;
      // Empresa A: PGR publicado e vencido, um rascunho vencido (não é o vigente: não conta),
      // medida de controle em atraso e treinamento vencido. A2: treinamento a vencer. Sem empresa:
      // estoque abaixo do mínimo e CA vencido.
      await admin.unsafe(`
      update public.pgr set published_at = now(), valid_until = '2020-01-01'
        where id = '${I.pgrA}';
      update public.pgr set valid_until = '2020-01-01' where id = '${X.pgrA2}';
      update public.epi_stock set balance = 0 where id = '${I.epiStockA}';
      update public.control_measures set applicable = true, action_deadline = '2020-01-01'
        where id = '${I.controlMeasureA}';
      insert into public.training_catalog (id, org_id, number, name, workload_hours, periodicity)
        values ('${TRAINING}', 'org_a', 1, 'NR-35', 8, 'annual');
      insert into public.training_records
        (org_id, employee_id, training_id, completed_at, valid_until) values
        ('org_a', '${I.employeeA}', '${TRAINING}', '2019-01-01', '2020-01-01'),
        ('org_a', '${X.employeeA2}', '${TRAINING}', current_date - 300, current_date + 5);
      insert into public.epi_catalog (id, org_id, type, category_id, name, ca_valid_until)
        values ('${CA_CATALOG}', 'org_a', 'epi', '${I.categoryA}', 'Luva', current_date - 5);
      insert into public.epi_stock (id, org_id, catalog_id, balance, min_quantity)
        values ('${CA_STOCK}', 'org_a', '${CA_CATALOG}', 3, 1);
    `);
    });
    afterAll(async () => {
      await admin?.end({ timeout: 5 });
    });

    it("owner e colaborador: o card do dashboard é o número da tela Pendências", async () => {
      for (const ctx of [OWNER, SCOPED, HEALTH]) {
        const dash = await runAsActor(ctx.userId, () => getDashboardSummary(ctx));
        const screen = await runAsActor(ctx.userId, () => getPendingOverview(ctx));
        expect([ctx.userId, dashboardNumbers(dash)]).toEqual([
          ctx.userId,
          fromPendingScreen(screen.providers),
        ]);
        expect(dash.pendingUnverified).toBe(false);
      }
    });

    it("escopo do ator: o colaborador conta só o que vê; sem Segurança, nada (null, não 0)", async () => {
      const owner = await runAsActor(OWNER.userId, () => getDashboardSummary(OWNER));
      // Só o PGR vigente (publicado) vencido conta; o rascunho vencido da A2 não.
      expect(owner.pending).toEqual({
        pgrsExpired: 1,
        controlsOverdue: 1,
        episLowStock: 1,
        episPendingReturn: 0,
        trainingsExpired: 1,
        trainingsDueSoon: 1,
        episCaExpired: 1,
        episCaDueSoon: 0,
      });
      const scoped = await runAsActor(SCOPED.userId, () => getDashboardSummary(SCOPED));
      // A2: só o treinamento a vencer; o estoque/CA sem empresa é visível a quem vê a Segurança.
      expect(scoped.pending).toEqual({
        pgrsExpired: 0,
        controlsOverdue: 0,
        episLowStock: 1,
        episPendingReturn: 0,
        trainingsExpired: 0,
        trainingsDueSoon: 1,
        episCaExpired: 1,
        episCaDueSoon: 0,
      });
      const health = await runAsActor(HEALTH.userId, () => getDashboardSummary(HEALTH));
      expect(Object.values(health.pending).every((n) => n === null)).toBe(true);
      expect(health.pendingUnverified).toBe(false);
    });

    it("KPIs = fatos da Trilha (mesma consulta `computeCoreKpis`)", async () => {
      for (const ctx of [OWNER, SCOPED]) {
        const dash = await runAsActor(ctx.userId, () => getDashboardSummary(ctx));
        const facts = await runAsActor(ctx.userId, () =>
          getOnboardingFacts(ctx.tenantId, ctx.userId),
        );
        for (const [key, value] of Object.entries(dash.kpis))
          expect([key, facts.counts[key as keyof typeof facts.counts]]).toEqual([
            key,
            value,
          ]);
      }
    });

    it(`não aumenta os comandos do dashboard (antes: ${QUERIES_BEFORE})`, async () => {
      for (const ctx of [OWNER, SCOPED, HEALTH]) {
        await runAsActor(ctx.userId, () => getDashboardSummary(ctx)); // aquece a conexão
        const after = await measured(ctx, () => getDashboardSummary(ctx));
        expect(after.queries).toBeLessThan(QUERIES_BEFORE);
        console.log(
          `§17-MEDIDA dashboard (${ctx.userId}): antes ${QUERIES_BEFORE}, depois ${after.queries}`,
        );
      }
    });
  },
);
