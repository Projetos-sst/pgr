/**
 * F8 · P4 (revisão, P2-5) — badge do header da Trilha: o layout protegido roda em toda
 * navegação autenticada, então lê só "há documento disponível?" (PGR publicado ou PCMSO
 * assinado vigente) numa consulta e num savepoint. A equipe e o resto do recorte Escritório só
 * são lidos na página. Conta as consultas com a opção `debug` do postgres-js. Falha de leitura
 * nunca esconde o badge (nunca vira "concluído"). Dados fictícios.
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
import { runAsActor } from "@/shared/db/session-actor";
import {
  getOfficeTrailBadge,
  getOnboardingProgress,
} from "@/shared/server/platform/onboarding-core";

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
const COLLAB: TenantContext = { ...OWNER, userId: X.scoped, role: "collaborator" };

async function measure<T>(ctx: TenantContext, fn: (c: TenantContext) => Promise<T>) {
  const before = mockQueries.count;
  mockQueries.text = [];
  const value = await runAsActor(ctx.userId, () => fn(ctx));
  const statements = [...mockQueries.text];
  return { value, queries: mockQueries.count - before, statements };
}

/** Consultas de dados (fora o controle de transação, savepoint e contexto da sessão). */
const dataQueries = (statements: string[]) =>
  statements.filter(
    (q) => !/^\s*(begin|commit|rollback|savepoint|release|select set_config)/i.test(q),
  );

(shouldRun ? describe : describe.skip)("Badge do header da Trilha", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`update pgr set published_at = null where org_id = 'org_a'`;
  });
  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  it("sem documento disponível → badge; PGR publicado → sem badge", async () => {
    expect((await measure(OWNER, getOfficeTrailBadge)).value).toEqual({ show: true });
    await admin`update pgr set published_at = now() where id = ${I.pgrA}`;
    try {
      expect((await measure(OWNER, getOfficeTrailBadge)).value).toEqual({ show: false });
    } finally {
      await admin`update pgr set published_at = null where id = ${I.pgrA}`;
    }
  });

  it("PGR publicado de outro tenant não esconde o badge", async () => {
    await admin`update pgr set published_at = now() where org_id = 'org_b'`;
    try {
      expect((await measure(OWNER, getOfficeTrailBadge)).value).toEqual({ show: true });
    } finally {
      await admin`update pgr set published_at = null where org_id = 'org_b'`;
    }
  });

  it("falha de leitura: o badge continua (nunca vira 'concluído')", async () => {
    await admin`update pgr set published_at = now() where id = ${I.pgrA}`;
    await admin.unsafe("revoke select on public.pgr from app_runtime");
    try {
      expect((await measure(OWNER, getOfficeTrailBadge)).value).toEqual({ show: true });
    } finally {
      await admin.unsafe("grant select on public.pgr to app_runtime");
      await admin`update pgr set published_at = null where id = ${I.pgrA}`;
    }
  });

  it("uma consulta de dados por navegação, sem a equipe; mede antes × depois", async () => {
    for (const ctx of [OWNER, COLLAB]) {
      const before = await measure(ctx, getOnboardingProgress);
      const after = await measure(ctx, getOfficeTrailBadge);
      const data = dataQueries(after.statements);
      expect(data).toHaveLength(1);
      expect(after.statements.join("\n")).not.toMatch(/org_memberships/);
      expect(after.queries).toBeLessThan(before.queries);
      console.log(
        `P4-MEDIDA layout (${ctx.role}): antes ${before.queries} comandos ` +
          `(${dataQueries(before.statements).length} consultas de dados), ` +
          `depois ${after.queries} comandos (${data.length} consulta de dados)`,
      );
    }
  });
});
