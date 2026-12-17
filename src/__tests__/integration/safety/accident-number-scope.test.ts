/**
 * Resíduo F7 — numeração de acidentes/incidentes sob o escopo do ator. `accidents` tem a policy
 * restritiva `accidents_actor_scope` (escopo por empresa): o `max(number)` lido pelo colaborador
 * com escopo enxerga só as empresas dele. Com um acidente de número maior em outra empresa, o
 * próximo número colidia (23505 → DUPLICATE). Mesmo caso da OS (0123,
 * `service_orders_max_number`). Contra Postgres efêmero, pelo papel de runtime. Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const mockStaff = jest.fn();
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator", "org:admin", "org:member"]),
  requireOfficeStaff: () => mockStaff(),
}));

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type { AccidentCreateInput } from "@/shared/domains/safety/accident";
import {
  createAccidentAction,
  listAccidentsAction,
} from "@/shared/server/actions/safety/accidents";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, appRuntimeClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

/** Acidente da empresa A, oculto ao colaborador só da A2, com o número que ele calcularia. */
const HIDDEN = "11111111-1111-4111-8111-1111111111d9";

const OWNER: TenantContext = {
  userId: X.owner,
  tenantId: "org_a",
  role: "owner",
  plan: "pro",
};
const SCOPED: TenantContext = { ...OWNER, userId: X.scoped, role: "org:member" };

const IN_A2: AccidentCreateInput = {
  companyId: X.companyA2,
  occurredAt: "2026-07-10T14:30:00Z",
  type: "typical",
  category: "without_leave",
  severity: "minor",
};

(shouldRun ? describe : describe.skip)("accidents — numeração sob escopo do ator", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    runtime = appRuntimeClient();
  });
  afterAll(async () => {
    await runtime?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await seedPgrBase(admin);
    // Seed: acidente nº 1 na empresa A e nº 2 na A2.
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by)
      values ('org_a', ${X.scoped}, ${X.companyA2}, null, 'safety', ${X.owner})`;
    await admin`insert into accidents
      (id, org_id, number, company_id, occurred_at, type, category, severity)
      values (${HIDDEN}, 'org_a', 3, ${I.companyA}, '2026-01-02T12:00:00Z', 'typical',
              'without_leave', 'minor')`;
    mockStaff.mockReset();
  });

  it("colaborador só da A2 cria acidente: numera depois de TODOS do escritório, sem colidir", async () => {
    mockStaff.mockResolvedValue(SCOPED);
    // Ele não vê o nº 3 (empresa A)...
    const visible = await listAccidentsAction({});
    expect(visible.ok && visible.data.rows.map((r) => r.number).sort()).toEqual([2]);

    // ...e ainda assim o próximo número é o do escritório (4), não 3 (DUPLICATE).
    const created = await createAccidentAction(IN_A2);
    expect(created).toMatchObject({ ok: true, data: { number: 4 } });

    mockStaff.mockResolvedValue(OWNER);
    const next = await createAccidentAction({ ...IN_A2, companyId: I.companyA });
    expect(next).toMatchObject({ ok: true, data: { number: 5 } });
  });

  it("a leitura do maior número recusa outro escritório (42501) e não devolve dado do acidente", async () => {
    await expect(
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        return tx`select public.accidents_max_number('org_b') as max`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    const [row] = await runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_a', true)`;
      await tx`select set_config('app.current_actor', ${X.scoped}, true)`;
      return tx`select public.accidents_max_number('org_a') as max`;
    });
    expect(row).toEqual({ max: 3 });
  });
});
