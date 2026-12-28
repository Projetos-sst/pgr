/**
 * NOB-110 (0123): Ordem de Serviço isolada por EMPRESA dentro do escritório. Antes, a policy
 * `service_orders_actor_scope` só olhava a obra (`work_unit_id`): OS sem obra ficava visível a
 * qualquer colaborador com escopo, inclusive a de funcionário de outra empresa. Agora a OS guarda
 * `company_id` (derivado da obra ou do funcionário por gatilho) e a policy aplica o escopo do ator
 * por empresa/obra; OS sem empresa só aparece para quem não tem restrição. Os itens seguem a OS.
 *
 * Cenário: colaborador C com escopo de Segurança na empresa A (X); OS sem obra com o funcionário
 * EY da empresa A2 (Y). Contra Postgres efêmero, pelo papel de runtime. Dados fictícios.
 */
import postgres from "postgres";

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
import { runAsActor } from "@/shared/db/session-actor";
import { getOnboardingFacts } from "@/shared/db/repositories/dashboard";
import { getDashboardSummary } from "@/shared/server/platform/dashboard-core";
import { fetchServiceOrderInstructionContext } from "@/shared/db/repositories/ai-service-order-instructions";
import {
  createServiceOrderAction,
  deleteServiceOrderAction,
  getServiceOrderAction,
  listServiceOrdersAction,
  setServiceOrderStatusAction,
  updateServiceOrderAction,
} from "@/shared/server/actions/safety/service-orders";
import { getServiceOrderSignatureViewAction } from "@/shared/server/actions/safety/service-order-signature";
import {
  createSignatureRequest,
  getSignatureStatus,
  signManually,
} from "@/shared/server/actions/signatures";
import { getPendingOverview } from "@/shared/server/platform/pending-items-core";
import {
  deleteCompanyAction,
  getCompanyDependentsAction,
} from "@/shared/server/actions/pgr/companies";
import { getServiceOrderSignatureSource } from "@/shared/db/repositories/service-order-signature";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import {
  adminClient,
  applyMigrations,
  requireIntegrationDatabaseUrl,
} from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const OS_Y = "11111111-1111-4111-8111-1111111111f1"; // sem obra, funcionário EY (empresa A2)
const OS_X_WU = "11111111-1111-4111-8111-1111111111f2"; // obra da empresa A, sem funcionário
const OS_X_EMP = "11111111-1111-4111-8111-1111111111f3"; // sem obra, funcionário EX (empresa A)
const OS_NONE = "11111111-1111-4111-8111-1111111111f4"; // sem obra e sem funcionário
const REQ_Y = "11111111-1111-4111-8111-1111111111f5"; // assinatura pendente da OS_Y
const EY = X.employeeA2;
const EX = I.employeeA;

function ctx(userId: string, role: string, tenantId = "org_a"): TenantContext {
  return { userId, tenantId, role, plan: "pro" };
}
const OWNER = ctx(X.owner, "owner");
const C = ctx(X.scoped, "org:member");
const OWNER_B = ctx("owner-b", "owner", "org_b");

function as(c: TenantContext) {
  mockStaff.mockResolvedValue(c);
}
const asActor = <T>(c: TenantContext, fn: () => Promise<T>) => runAsActor(c.userId, fn);

const UPDATE_BASE = {
  title: "OS editada",
  openedAt: "2026-07-10",
  status: "open" as const,
  items: [],
};

(shouldRun ? describe : describe.skip)("service_orders — isolamento por empresa", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;

  async function asRuntime<T>(
    actor: string | null,
    fn: (tx: postgres.TransactionSql) => Promise<T>,
  ): Promise<T> {
    return runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_a', true)`;
      if (actor) await tx`select set_config('app.current_actor', ${actor}, true)`;
      return fn(tx);
    }) as Promise<T>;
  }

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    runtime = postgres(requireIntegrationDatabaseUrl(), { max: 1, prepare: false });
  });
  afterAll(async () => {
    await runtime?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by)
      values ('org_a', ${X.scoped}, ${I.companyA}, null, 'safety', ${X.owner})`;
    // Sem `company_id`: o gatilho o deriva (e o mesmo seed vale para o estado antes da 0123).
    await admin.unsafe(`
      insert into public.service_orders
        (id, org_id, number, title, opened_at, assigned_employee_id, work_unit_id) values
        ('${OS_Y}', 'org_a', 1, 'OS Y', '2026-07-01', '${EY}', null),
        ('${OS_X_WU}', 'org_a', 2, 'OS X obra', '2026-07-01', null, '${I.workUnitA}'),
        ('${OS_X_EMP}', 'org_a', 3, 'OS X func', '2026-07-01', '${EX}', null),
        ('${OS_NONE}', 'org_a', 4, 'OS sem empresa', '2026-07-01', null, null);
      insert into public.service_order_items (org_id, service_order_id, description, source_type)
        values ('org_a', '${OS_Y}', 'Item da OS Y', 'manual'),
               ('org_a', '${OS_X_EMP}', 'Item da OS X', 'manual');
      insert into public.signature_requests
        (id, org_id, target_type, target_id, token_hash, payload, status, expires_at) values
        ('${REQ_Y}', 'org_a', 'service_order', '${OS_Y}', 'scope-os-y', '{}'::jsonb, 'pending',
         now() + interval '1 day');
    `);
    mockStaff.mockReset();
  });

  async function listIds(c: TenantContext): Promise<string[]> {
    as(c);
    const result = await listServiceOrdersAction({ pageSize: 50 });
    if (!result.ok) throw new Error(result.error.code);
    return result.data.rows.map((r) => r.id).sort();
  }

  it("C lista só as OS da empresa X (com obra ou com funcionário de X)", async () => {
    expect(await listIds(C)).toEqual([OS_X_WU, OS_X_EMP].sort());
  });

  it("OS sem empresa: o dono vê, C não", async () => {
    expect(await listIds(OWNER)).toEqual([OS_Y, OS_X_WU, OS_X_EMP, OS_NONE].sort());
    as(C);
    const detail = await getServiceOrderAction(OS_NONE);
    expect(detail).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("org B não vê nada do org A", async () => {
    expect(await listIds(OWNER_B)).toEqual([]);
  });

  it("C não detalha a OS de Y nem vê a assinatura dela", async () => {
    as(C);
    expect(await getServiceOrderAction(OS_Y)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(
      await getServiceOrderSignatureViewAction({ serviceOrderId: OS_Y }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await getSignatureStatus(REQ_Y)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    // Contexto da IA: a OS alheia nunca chega ao LLM.
    expect(
      await asActor(C, () => fetchServiceOrderInstructionContext("org_a", OS_Y)),
    ).toBeNull();
  });

  it("C não assina manualmente nem pede assinatura da OS de Y pela infra genérica", async () => {
    as(C);
    expect(await signManually(REQ_Y, { signerName: "Intruso" })).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(
      await createSignatureRequest({
        targetType: "service_order",
        targetId: OS_Y,
        payload: {
          documentTitle: "OS nº 1 — OS Y",
          serviceOrderNumber: 1,
          companyName: "A2 Ltda",
          employeeName: "Func A2",
          issuedAt: "2026-07-01",
          items: [{ description: "Item" }],
        },
      }),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    const [req] = await admin`select status from signature_requests where id = ${REQ_Y}`;
    expect(req.status).toBe("pending");
    // O dono continua assinando manualmente (guarda não bloqueia quem vê a OS).
    as(OWNER);
    expect(await signManually(REQ_Y, { signerName: "Dono" })).toMatchObject({ ok: true });
  });

  it("C não edita, não muda status e não exclui a OS de Y", async () => {
    as(C);
    expect(await updateServiceOrderAction(OS_Y, UPDATE_BASE)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await setServiceOrderStatusAction(OS_Y, "in_progress")).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    expect(await deleteServiceOrderAction(OS_Y)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    const [row] =
      await admin`select title, status from service_orders where id = ${OS_Y}`;
    expect(row).toEqual({ title: "OS Y", status: "open" });
  });

  it("C não reatribui a EY uma OS sua", async () => {
    as(C);
    const result = await updateServiceOrderAction(OS_X_EMP, {
      ...UPDATE_BASE,
      assignedEmployeeId: EY,
    });
    expect(result.ok).toBe(false);
    const [row] =
      await admin`select assigned_employee_id from service_orders where id = ${OS_X_EMP}`;
    expect(row.assigned_employee_id).toBe(EX);
  });

  it("INSERT cru de C com EY → 42501", async () => {
    await expect(
      asRuntime(
        X.scoped,
        (
          tx,
        ) => tx`insert into service_orders (org_id, number, title, opened_at, assigned_employee_id)
          values ('org_a', 90, 'cru', '2026-07-01', ${EY})`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("SELECT cru de service_order_items da OS de Y como C → 0 linhas", async () => {
    const rows = await asRuntime(
      X.scoped,
      (tx) => tx`select id from service_order_items where service_order_id = ${OS_Y}`,
    );
    expect(rows).toHaveLength(0);
    const mine = await asRuntime(
      X.scoped,
      (tx) => tx`select id from service_order_items where service_order_id = ${OS_X_EMP}`,
    );
    expect(mine).toHaveLength(1);
  });

  it("contagens do dashboard, da trilha e das pendências de C excluem a OS de Y", async () => {
    const dashC = await asActor(C, () => getDashboardSummary(C));
    expect(dashC.serviceOrdersSummary?.total).toBe(2);
    const dashOwner = await asActor(OWNER, () => getDashboardSummary(OWNER));
    expect(dashOwner.serviceOrdersSummary?.total).toBe(4);

    const factsC = await asActor(C, () => getOnboardingFacts("org_a", X.scoped));
    expect(factsC.counts.serviceOrders).toBe(2);

    const pendingC = await asActor(C, () => getPendingOverview(C));
    const keyC = pendingC.providers.find(
      (p) => p.key === "service_order_signatures_pending",
    );
    expect(keyC?.count ?? 0).toBe(0);
    const pendingOwner = await asActor(OWNER, () => getPendingOverview(OWNER));
    const keyOwner = pendingOwner.providers.find(
      (p) => p.key === "service_order_signatures_pending",
    );
    expect(keyOwner?.count).toBe(1);
  });

  it("obra de X + funcionário de Y → VALIDATION (mesmo para o dono)", async () => {
    as(OWNER);
    const created = await createServiceOrderAction({
      title: "OS incoerente",
      openedAt: "2026-07-10",
      workUnitId: I.workUnitA,
      assignedEmployeeId: EY,
    });
    expect(created).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    const updated = await updateServiceOrderAction(OS_X_WU, {
      ...UPDATE_BASE,
      workUnitId: I.workUnitA,
      assignedEmployeeId: EY,
    });
    expect(updated).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("a empresa é derivada da obra ou do funcionário e não volta a NULL na edição", async () => {
    const rows = await admin<{ id: string; company_id: string | null }[]>`
      select id, company_id from service_orders order by number`;
    expect(Object.fromEntries(rows.map((r) => [r.id, r.company_id]))).toEqual({
      [OS_Y]: X.companyA2,
      [OS_X_WU]: I.companyA,
      [OS_X_EMP]: I.companyA,
      [OS_NONE]: null,
    });

    as(C);
    const cleared = await updateServiceOrderAction(OS_X_EMP, UPDATE_BASE);
    expect(cleared.ok).toBe(true);
    const [row] =
      await admin`select company_id from service_orders where id = ${OS_X_EMP}`;
    expect(row.company_id).toBe(I.companyA);
    // E C continua vendo a OS que criou/editou na empresa dele.
    expect(await listIds(C)).toEqual([OS_X_WU, OS_X_EMP].sort());

    // Criada por C com funcionário de X: entra na empresa X e fica visível para C.
    const created = await createServiceOrderAction({
      title: "OS nova de C",
      openedAt: "2026-07-10",
      assignedEmployeeId: EX,
    });
    expect(created.ok).toBe(true);
    // Numerada depois de TODAS as OS do escritório (inclusive as ocultas a C): sem colisão.
    if (created.ok) {
      expect(created.data.companyId).toBe(I.companyA);
      expect(created.data.number).toBe(5);
    }
  });

  it("excluir empresa com OS (assinada ou não) → IN_USE; a OS continua lá", async () => {
    const Z = "11111111-1111-4111-8111-1111111111e1";
    const WZ = "11111111-1111-4111-8111-1111111111e2";
    const OS_Z1 = "11111111-1111-4111-8111-1111111111e3";
    const OS_Z2 = "11111111-1111-4111-8111-1111111111e4";
    await admin.unsafe(`
      insert into public.companies (id, org_id, cnpj, razao_social)
        values ('${Z}', 'org_a', '66777888000199', 'Z Ltda');
      insert into public.work_units (id, org_id, company_id, name, description)
        values ('${WZ}', 'org_a', '${Z}', 'WU Z', 'desc');
      insert into public.service_orders (id, org_id, number, title, opened_at, work_unit_id) values
        ('${OS_Z1}', 'org_a', 10, 'OS Z aberta', '2026-07-01', '${WZ}'),
        ('${OS_Z2}', 'org_a', 11, 'OS Z assinada', '2026-07-01', '${WZ}');
      insert into public.signature_requests
        (org_id, target_type, target_id, token_hash, payload, status, expires_at, used_at)
        values ('org_a', 'service_order', '${OS_Z2}', 'scope-os-z2', '{}'::jsonb, 'signed',
                now() + interval '1 day', now());
    `);
    as(OWNER);
    expect(await getCompanyDependentsAction(Z)).toMatchObject({
      ok: true,
      data: { workUnits: 1, serviceOrders: 2 },
    });
    expect(await deleteCompanyAction(Z)).toMatchObject({
      ok: false,
      error: { code: "IN_USE" },
    });
    const kept =
      await admin`select id from service_orders where id in (${OS_Z1}, ${OS_Z2})`;
    expect(kept).toHaveLength(2);

    // Sem OS, a empresa continua excluível.
    await admin`delete from service_orders where id in (${OS_Z1}, ${OS_Z2})`;
    expect(await deleteCompanyAction(Z)).toMatchObject({ ok: true });
  });

  it("assinatura da OS mostra a empresa da OS (obra), não a do funcionário", async () => {
    const src = await asActor(OWNER, () =>
      getServiceOrderSignatureSource("org_a", OS_X_WU),
    );
    expect(src?.companyName).toBe("A Ltda");
  });

  it("INSERT sem obra e sem funcionário ignora company_id vindo do cliente", async () => {
    const [row] =
      await admin`insert into service_orders (org_id, number, title, opened_at, company_id)
      values ('org_a', 99, 'cliente manda empresa', '2026-07-01', ${I.companyA}) returning company_id`;
    expect(row.company_id).toBeNull();
  });
});
