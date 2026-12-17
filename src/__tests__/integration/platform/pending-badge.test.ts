/**
 * F8 · P9 — sino do header: roda em toda carga do layout da equipe, então lê o mínimo — um
 * comando `select exists(…), …` com os provedores visíveis das Pendências (mais as áreas do
 * colaborador), sem contagens nem savepoints. Mede antes (o sino lia o dashboard inteiro) ×
 * depois, com a opção `debug` do postgres-js. Mesma fonte das Notificações; falha → `failed`.
 * M4: os provedores da Medicina são DERIVADOS em TypeScript (mesmas funções `org*Tx` dos grupos
 * legados). O comando único do sino leva, por provedor da Medicina, um `exists` de candidato
 * (condição necessária e barata; exato na comunicação, na CAT e no termo); a função `org*Tx` só roda quando há candidato.
 * Número de comandos FIXO por fixture: sem dado da Medicina (caminho curto) e com uma linha por
 * fonte. Dados fictícios.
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
const HEALTH: TenantContext = { ...OWNER, userId: X.healthOnly, role: "collaborator" };
const DOCTOR = "11111111-1111-1111-1111-1111111111f1";
const ASSIGNMENT = "11111111-1111-1111-1111-1111111111f2";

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
      ('org_a', ${X.scoped}, ${X.companyA2}, null, 'safety', ${X.owner}),
      ('org_a', ${X.healthOnly}, ${I.companyA}, null, 'health', ${X.owner})`;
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

  /** Comandos de dados do sino para cada viewer (owner, só Medicina da A, só Segurança da A2). */
  async function badgeData() {
    const out: Record<string, number> = {};
    for (const [name, ctx] of [
      ["owner", OWNER],
      ["health", HEALTH],
      ["safety", SCOPED],
    ] as const) {
      const after = await measure(ctx, () => getNotificationsBadge(ctx));
      expect(after.value.failed).toBe(false);
      out[name] = dataQueries(after.statements).length;
      // Sem savepoint por provedor; só o das áreas do colaborador.
      expect(after.statements.filter((q) => /^\s*savepoint/i.test(q))).toHaveLength(
        ctx === OWNER ? 0 : 1,
      );
    }
    return out;
  }

  it("sem dado da Medicina: caminho curto — 1 comando (owner), 2 (colaborador: + áreas); mede antes × depois", async () => {
    expect(await badgeData()).toEqual({ owner: 1, health: 2, safety: 2 });
    for (const ctx of [OWNER, SCOPED]) {
      // Antes da P9, o sino chamava `listNotificationsAction` → dashboard inteiro.
      const before = await measure(ctx, () => getDashboardSummary(ctx.tenantId));
      const after = await measure(ctx, () => getNotificationsBadge(ctx));
      const page = await measure(ctx, () => getPendingOverview(ctx));
      expect(after.queries).toBeLessThan(before.queries);
      console.log(
        `P9-MEDIDA sino (${ctx.role}): antes ${before.queries} comandos ` +
          `(${dataQueries(before.statements).length} consultas de dados), ` +
          `depois ${after.queries} comandos (${dataQueries(after.statements).length} de dados). ` +
          `Página /pending-items depois: ${page.queries} comandos ` +
          `(${dataQueries(page.statements).length} de dados), uma transação.`,
      );
    }
  });

  describe("com uma linha por fonte da Medicina", () => {
    beforeAll(async () => {
      // Empresa A: comunicação ao PGR aberta, CAT sem desfecho, termo de custódia aguardando o
      // aceite (sucessor ainda não designado) e requisito de imunização sem dose no GES A.
      // Empresa A2: mudança de lotação (troca de função) a avaliar.
      await admin`insert into medicos (id, org_id, name, crm, profession, status)
        values (${DOCTOR}, 'org_a', 'Dra. Ficticia Sino', '93101', 'physician', 'active')`;
      await admin.unsafe(`
        insert into public.pcmso_coordinator_assignments
          (id, org_id, company_id, medico_id, starts_on, ends_on, end_reason, created_by)
          values ('${ASSIGNMENT}', 'org_a', '${I.companyA}', '${DOCTOR}', '2025-01-01',
                  '2025-12-31', 'Encerramento ficticio', '${X.owner}');
        insert into public.medical_record_custody_transfers
          (org_id, company_id, from_assignment_id, transfer_on, inventory_counts,
           inventory_sha256, opened_by)
          values ('org_a', '${I.companyA}', '${ASSIGNMENT}', '2025-12-31',
                  '{"employees":0,"exams":0}'::jsonb, '${"a".repeat(64)}', '${X.owner}');
        insert into public.medical_pgr_communications
          (org_id, company_id, basis, scope_kind, ges_id, scope_label, subject, description,
           destination, authored_by_medico_id, created_by) values
          ('org_a', '${I.companyA}', 'other', 'ges', '${I.gesA}', 'GES A', 'Assunto sino',
           'Descricao ficticia da comunicacao do sino.', 'internal_pgr', '${DOCTOR}', 'medico');
        insert into public.medical_cat_notices
          (org_id, company_id, employee_id, health_exam_id, nature, event_on, leave_recommended,
           social_security_referral_recommended, authored_by_medico_id, created_by) values
          ('org_a', '${I.companyA}', '${I.employeeA}', '${X.examA}', 'work_accident',
           '2026-01-02', false, false, '${DOCTOR}', 'medico');
        insert into public.occupational_immunization_requirements
          (org_id, company_id, ges_id, vaccine_name, required_doses, basis_reference,
           created_by_medico_id, updated_by_medico_id, created_by, updated_by) values
          ('org_a', '${I.companyA}', '${I.gesA}', 'Vacina ficticia', 1,
           'Referencia ficticia do requisito', '${DOCTOR}', '${DOCTOR}', 'medico', 'medico');
        update public.employees set job_role_id = null where id = '${X.employeeA2}';
      `);
    });

    it("cada provedor da Medicina aparece no sino, com as mesmas chaves das Notificações", async () => {
      const owner = await runAsActor(OWNER.userId, () => getNotificationsBadge(OWNER));
      expect(owner.keys).toEqual(
        expect.arrayContaining([
          "medical_communications_open",
          "cat_notices_pending",
          "custody_transfers_pending",
          "immunization_pending",
          "risk_change_exams_pending",
        ]),
      );
      for (const ctx of [OWNER, HEALTH, SCOPED]) {
        const badge = await runAsActor(ctx.userId, () => getNotificationsBadge(ctx));
        const notes = await runAsActor(ctx.userId, () => getNotifications(ctx));
        expect([...badge.keys].sort()).toEqual(
          notes
            .filter((n) => n.status === "ok")
            .map((n) => n.key)
            .sort(),
        );
      }
    });

    it("teto de comandos com dados: a função `org*Tx` só roda para o provedor com candidato", async () => {
      // owner: 1 comando + imunização (4) + mudança de riscos (4); a comunicação, a CAT e o termo
      // saem exatos do comando único (follow-up da M4: os terminais saem na própria consulta;
      // antes 15). health (só a A): áreas + 1 + imunização (a mudança é da A2; antes 10). safety
      // (só a A2, equipe do PGR): áreas + 1 (a comunicação é da A: sem candidato no escopo dele).
      expect(await badgeData()).toEqual({ owner: 9, health: 6, safety: 2 });
    });

    it("falha de leitura da Medicina no sino → `failed`, nunca 'sem pendências'", async () => {
      // No comando único (candidato da comunicação) e dentro de uma função `org*Tx` (registros de
      // imunização, lidos só depois do candidato).
      for (const table of [
        "medical_pgr_communications",
        "occupational_immunization_records",
      ]) {
        await admin.unsafe(`revoke select on public.${table} from app_runtime`);
        try {
          const badge = await runAsActor(OWNER.userId, () =>
            getNotificationsBadge(OWNER),
          );
          expect({ table, badge }).toEqual({ table, badge: { keys: [], failed: true } });
        } finally {
          await admin.unsafe(`grant select on public.${table} to app_runtime`);
        }
      }
    });
  });
});
