/**
 * F8 · P9 — sino do header: roda em toda carga do layout da equipe, então lê o mínimo — um
 * comando `select exists(…), …` com os provedores visíveis das Pendências (mais as áreas do
 * colaborador), sem contagens nem savepoints. Mede antes (o sino lia o dashboard inteiro) ×
 * depois, com a opção `debug` do postgres-js. Mesma fonte das Notificações; falha → `failed`.
 * M4: os provedores da Medicina são DERIVADOS em TypeScript (mesmas funções `org*Tx` dos grupos
 * legados); o sino soma as leituras deles (sem savepoint). Para quem não tem a área `health`, só
 * a comunicação ao PGR (das duas áreas) é lida. Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

const mockQueries = { count: 0, text: [] as string[] };
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  const real = actual.default ?? actual;
  const wrapped = (url: string, options: Record<string, unknown> = {}) =>
    real(url, {
      ...options,
      debug: (_connection: number, query: string) => {
        mockQueries.count += 1;
        mockQueries.text.push(query);
      },
    });
  Object.assign(wrapped, real);
  return { __esModule: true, default: wrapped };
});

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getDashboardSummary } from "@/shared/db/repositories/dashboard";
import { readPending } from "@/shared/db/repositories/pending-items";
import type { PendingProviderKey } from "@/shared/domains/platform/pending-providers";
import { runAsActor } from "@/shared/db/session-actor";
import {
  getNotifications,
  getNotificationsBadge,
} from "@/shared/server/platform/notifications-core";
import { getPendingOverview } from "@/shared/server/platform/pending-items-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const OWNER: TenantContext = {
  userId: X.owner,
  tenantId: "org_a",
  role: "owner",
  plan: "pro",
};
const SCOPED: TenantContext = { ...OWNER, userId: X.scoped, role: "org:member" };
const MEDICAL: PendingProviderKey[] = [
  "medical_communications_open",
  "cat_notices_pending",
  "custody_transfers_pending",
  "immunization_pending",
  "risk_change_exams_pending",
];

async function measure<T>(ctx: TenantContext, fn: () => Promise<T>) {
  const before = mockQueries.count;
  mockQueries.text = [];
  const value = await runAsActor(ctx.userId, fn);
  return {
    value,
    queries: mockQueries.count - before,
    statements: [...mockQueries.text],
  };
}

/** Consultas de dados (fora o controle de transação, savepoint e contexto da sessão). */
const dataQueries = (statements: string[]) =>
  statements.filter(
    (q) => !/^\s*(begin|commit|rollback|savepoint|release|select set_config)/i.test(q),
  );

(shouldRun ? describe : describe.skip)("Sino das Notificações — leitura mínima", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.scoped}, ${X.companyA2}, null, 'safety', ${X.owner})`;
    // Empresa A: PGR publicado e vencido + estoque abaixo do mínimo. A2: nada pendente.
    await admin.unsafe(`
      update public.pgr set published_at = now(), valid_until = '2020-01-01'
        where id = '${I.pgrA}';
      update public.epi_stock set balance = 0 where id = '${I.epiStockA}';
    `);
  });
  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  it("mesma fonte: as chaves do sino são as dos avisos 'ok' das Notificações", async () => {
    for (const ctx of [OWNER, SCOPED]) {
      const badge = await runAsActor(ctx.userId, () => getNotificationsBadge(ctx));
      const notes = await runAsActor(ctx.userId, () => getNotifications(ctx));
      expect(badge.failed).toBe(false);
      expect([...badge.keys].sort()).toEqual(
        notes
          .filter((n) => n.status === "ok")
          .map((n) => n.key)
          .sort(),
      );
    }
    const owner = await runAsActor(OWNER.userId, () => getNotificationsBadge(OWNER));
    expect(owner.keys).toEqual(
      expect.arrayContaining(["pgrs_expired", "epis_low_stock"]),
    );
    // Todas as empresas do seed têm serviço: nada a habilitar.
    expect(owner.keys).not.toContain("companies_without_service");
    // O colaborador só da A2 não vê o PGR vencido da A (escopo), mas o estoque sem empresa sim.
    const scoped = await runAsActor(SCOPED.userId, () => getNotificationsBadge(SCOPED));
    expect(scoped.keys).not.toContain("pgrs_expired");
    expect(scoped.keys).toContain("epis_low_stock");
    expect(scoped.keys).not.toContain("companies_without_service");
  });

  it("/notifications mantém as chaves e os campos de antes (a REST só ganha campos)", async () => {
    const notes = await runAsActor(OWNER.userId, () => getNotifications(OWNER));
    const pgr = notes.find((n) => n.key === "pgrs_expired");
    expect(pgr).toMatchObject({
      type: "pgrs_expired",
      title: "1 PGR(s) vencido(s)",
      href: "/pgr",
      severity: "high",
      providerKey: "pgr_validity",
    });
    expect(notes.map((n) => n.key)).toContain("epis_low_stock");
  });

  it("falha de leitura → `failed` (o sino mostra '!'), nunca 'sem pendências'", async () => {
    await admin.unsafe("revoke select on public.pgr from app_runtime");
    try {
      const badge = await runAsActor(OWNER.userId, () => getNotificationsBadge(OWNER));
      expect(badge).toEqual({ keys: [], failed: true });
    } finally {
      await admin.unsafe("grant select on public.pgr to app_runtime");
    }
  });

  it("um comando de dados por carga (owner, + Medicina) e dois (colaborador: + áreas); mede antes × depois", async () => {
    // M4: só as leituras da Medicina (as mesmas `org*Tx`), medidas à parte. O colaborador só de
    // Segurança lê apenas a comunicação ao PGR.
    const medicineFor = async (ctx: TenantContext, keys: PendingProviderKey[]) =>
      dataQueries(
        (
          await measure(ctx, () =>
            readPending(ctx.tenantId, ctx.userId, (r) => r.existence(keys)),
          )
        ).statements,
      ).length;
    const medicine = new Map([
      [OWNER, await medicineFor(OWNER, MEDICAL)],
      [SCOPED, await medicineFor(SCOPED, ["medical_communications_open"])],
    ]);
    expect(medicine.get(OWNER)).toBeGreaterThan(medicine.get(SCOPED)!);
    for (const ctx of [OWNER, SCOPED]) {
      const medicineData = medicine.get(ctx)!;
      // Antes da P9, o sino chamava `listNotificationsAction` → dashboard inteiro.
      const before = await measure(ctx, () => getDashboardSummary(ctx.tenantId));
      const after = await measure(ctx, () => getNotificationsBadge(ctx));
      const page = await measure(ctx, () => getPendingOverview(ctx));
      const data = dataQueries(after.statements);
      // 1 comando para todos os provedores SQL (+ as áreas, no colaborador) + a Medicina visível.
      expect(data).toHaveLength((ctx === OWNER ? 1 : 2) + medicineData);
      // Sem savepoint por provedor; só o das áreas do colaborador.
      expect(after.statements.filter((q) => /^\s*savepoint/i.test(q))).toHaveLength(
        ctx === OWNER ? 0 : 1,
      );
      expect(after.queries).toBeLessThan(before.queries);
      expect(dataQueries(after.statements).length).toBeLessThan(
        dataQueries(before.statements).length,
      );
      console.log(
        `P9-MEDIDA sino (${ctx.role}): antes ${before.queries} comandos ` +
          `(${dataQueries(before.statements).length} consultas de dados), ` +
          `depois ${after.queries} comandos (${data.length} de dados; Medicina ${medicineData}). ` +
          `Página /pending-items depois: ${page.queries} comandos ` +
          `(${dataQueries(page.statements).length} de dados), uma transação.`,
      );
    }
  });
});
