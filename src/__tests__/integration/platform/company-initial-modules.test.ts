/**
 * Serviços escolhidos no cadastro da empresa (reextração da #137, SEG-05), pela Action e pela
 * REST, contra o Postgres efêmero. Regra da 0078: só o owner habilita serviço. Colaborador que
 * envia `initialModules` recebe FORBIDDEN e nada é criado (mesmo padrão de
 * `changeCompanyModuleAction`); sem seleção, o cadastro segue como antes. Empresa, serviços e
 * histórico gravam na mesma transação. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));

import { POST as COMPANY_POST } from "@/app/api/v1/companies/route";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { createCompanyAction } from "@/shared/server/actions/pgr/companies";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const OWNER: TenantContext = {
  tenantId: "org_a",
  userId: "modules-owner",
  role: "owner",
  plan: "free",
};
const COLLABORATOR: TenantContext = {
  ...OWNER,
  userId: "modules-collaborator",
  role: "collaborator",
};
const company = { razaoSocial: "Empresa com serviços Ltda", riskGrade: "2" };

function post(body: unknown, ctx: TenantContext = OWNER) {
  return COMPANY_POST(
    new NextRequest("http://localhost/api/v1/companies", {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        "x-dev-tenant": ctx.tenantId,
        "x-dev-user": ctx.userId,
        "x-dev-role": ctx.role,
      },
    }),
  );
}

(enabled ? describe : describe.skip)("cadastro da empresa com serviços iniciais", () => {
  let admin: ReturnType<typeof postgres>;
  const oldEnv = { ...process.env };

  const companiesNamed = (name: string) =>
    admin`select id from companies where razao_social = ${name}`;
  const modulesOf = (companyId: string) =>
    admin`select module, enabled from company_modules where company_id = ${companyId} order by module`;
  const eventsOf = (companyId: string) =>
    admin`select module, previous_enabled, enabled, changed_by, reason
      from company_module_events where company_id = ${companyId} order by module`;

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
  });
  afterAll(async () => {
    process.env = oldEnv;
    await admin?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    await seedPgrBase(admin);
    await admin`insert into users (id, email) values
      (${OWNER.userId}, 'owner@modules.test'), (${COLLABORATOR.userId}, 'collab@modules.test')`;
    await admin`insert into org_memberships (org_id, user_id, role) values
      ('org_a', ${OWNER.userId}, 'owner'), ('org_a', ${COLLABORATOR.userId}, 'collaborator')`;
    jest.mocked(requireOfficeStaff).mockResolvedValue(OWNER);
  });

  it("Action do owner: empresa, serviços e histórico com o ator e o motivo", async () => {
    const result = await createCompanyAction({
      ...company,
      initialModules: ["pgr", "medicine"],
      moduleReason: "Contrato fictício 12/2026",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await modulesOf(result.data.id)).toEqual([
      { module: "medicine", enabled: true },
      { module: "pgr", enabled: true },
    ]);
    expect(await eventsOf(result.data.id)).toEqual(
      ["medicine", "pgr"].map((module) => ({
        module,
        previous_enabled: false,
        enabled: true,
        changed_by: OWNER.userId,
        reason: "Contrato fictício 12/2026",
      })),
    );
  });

  it("REST do owner: 201 com um serviço; sem seleção segue sem serviços, como antes", async () => {
    const withMedicine = await post({
      ...company,
      razaoSocial: "Só Medicina Ltda",
      initialModules: ["medicine"],
      moduleReason: "Proposta aceita",
    });
    expect(withMedicine.status).toBe(201);
    const created = await withMedicine.json();
    expect(await modulesOf(created.id)).toEqual([{ module: "medicine", enabled: true }]);

    const plain = await post({ ...company, razaoSocial: "Sem serviços Ltda" });
    expect(plain.status).toBe(201);
    const bare = await plain.json();
    expect(await modulesOf(bare.id)).toEqual([]);
    expect(await eventsOf(bare.id)).toEqual([]);
  });

  it("colaborador com serviços → FORBIDDEN e nada é criado; sem serviços, cadastra", async () => {
    jest.mocked(requireOfficeStaff).mockResolvedValue(COLLABORATOR);
    const input = {
      ...company,
      initialModules: ["pgr" as const],
      moduleReason: "Tentativa",
    };
    const action = await createCompanyAction(input);
    expect(!action.ok && action.error.code).toBe("FORBIDDEN");
    const rest = await post(input, COLLABORATOR);
    expect(rest.status).toBe(403);
    expect(await companiesNamed(company.razaoSocial)).toHaveLength(0);

    expect((await createCompanyAction(company)).ok).toBe(true);
    expect(
      (await post({ ...company, razaoSocial: "Outra Ltda" }, COLLABORATOR)).status,
    ).toBe(201);
  });

  it("mesma transação: o banco recusa o serviço e a empresa não fica gravada", async () => {
    // O header diz owner, mas a conta é colaboradora no banco: a policy restritiva de
    // `company_modules` (owner do escritório) recusa e a transação inteira volta.
    const spoofed = { ...COLLABORATOR, role: "owner" as const };
    const response = await post(
      { ...company, initialModules: ["pgr"], moduleReason: "Atomicidade" },
      spoofed,
    );
    expect(response.status).toBe(403);
    expect(await companiesNamed(company.razaoSocial)).toHaveLength(0);
  });

  it("motivo ausente, serviço repetido ou desconhecido → 422 e nada é criado", async () => {
    for (const body of [
      { ...company, initialModules: ["pgr"] },
      { ...company, initialModules: ["pgr", "pgr"], moduleReason: "Teste" },
      { ...company, initialModules: ["admin"], moduleReason: "Teste" },
    ]) {
      const response = await post(body);
      expect(response.status).toBe(422);
    }
    const action = await createCompanyAction({ ...company, initialModules: ["pgr"] });
    expect(action).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fields: { moduleReason: expect.any(String) } },
    });
    expect(await companiesNamed(company.razaoSocial)).toHaveLength(0);
  });
});
