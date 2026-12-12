/**
 * Cadastro de clínicas (NOB-122, questionário do médico P2) contra Postgres efêmero: CRUD por
 * Server Action e REST, CNPJ único por escritório (DUPLICATE), isolamento (404 entre tenants e
 * RLS), papel cliente (403), clínica em uso no plano de exames (IN_USE, FK RESTRICT) e
 * `/dependents`. Dados fictícios.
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

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  createClinicAction,
  deleteClinicAction,
  getClinicAction,
  getClinicDependentsAction,
  listClinicOptionsAction,
  listClinicsAction,
  updateClinicAction,
} from "@/shared/server/actions/medicine/clinics";
import { GET as LIST, POST as CREATE } from "@/app/api/v1/clinics/route";
import { DELETE, GET as SHOW, PUT } from "@/app/api/v1/clinics/[id]/route";
import { GET as DEPENDENTS } from "@/app/api/v1/clinics/[id]/dependents/route";
import { POST as CREATE_MEDICO } from "@/app/api/v1/medicos/route";
import { PUT as UPDATE_MEDICO } from "@/app/api/v1/medicos/[id]/route";
import { POST as DESIGNATE } from "@/app/api/v1/companies/[id]/pcmso-coordinators/route";
import { PUT as CLOSE_COORDINATOR } from "@/app/api/v1/pcmso-coordinators/[id]/route";
import { CLINIC_CNPJ_TAKEN_MESSAGE } from "@/shared/domains/medicine/clinics";
import { adminClient, applyMigrations, appRuntimeClient } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const ownerB: TenantContext = {
  ...owner,
  tenantId: "org_b",
  userId: "owner-b",
  plan: "pro",
};
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const CNPJ = "11222333000181";

const req = (ctx: TenantContext, method = "GET", body?: unknown, query = "") =>
  new NextRequest(`http://localhost/api/v1/clinics${query}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const byId = (id: string) => ({ params: Promise.resolve({ id }) });

(enabled ? describe : describe.skip)("clínicas (NOB-122)", () => {
  let admin: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
  });
  afterAll(async () => {
    process.env = originalEnv;
    await admin?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    jest.clearAllMocks();
    await seedPgrBase(admin);
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireOfficeStaff as jest.Mock).mockResolvedValue(owner);
  });

  const create = async (input: Parameters<typeof createClinicAction>[0]) => {
    const result = await createClinicAction(input);
    if (!result.ok) throw new Error(`clínica não criada: ${result.error.message}`);
    return result.data;
  };

  it("CRUD por Server Action: cria, busca, lista com filtro, edita, opções só ativas, exclui", async () => {
    const created = await create({
      name: " Clínica Fictícia Centro ",
      cnpj: "11.222.333/0001-81",
      zipCode: "65000-000",
      city: "São Luís",
      state: "ma",
      email: "contato@clinica.example",
    });
    expect(created).toMatchObject({
      orgId: "org_a",
      name: "Clínica Fictícia Centro",
      cnpj: CNPJ,
      state: "MA",
      status: "active",
    });
    const other = await create({ name: "Clínica Fictícia Norte", city: "Imperatriz" });
    const list = await listClinicsAction({ search: "luís" });
    expect(list.ok && list.data).toMatchObject({ total: 1, rows: [{ id: created.id }] });
    const byCnpj = await listClinicsAction({ search: "11222333" });
    expect(byCnpj.ok && byCnpj.data.total).toBe(1);
    const updated = await updateClinicAction(other.id, {
      name: "Clínica Fictícia Norte",
      status: "inactive",
    });
    expect(updated.ok && updated.data.status).toBe("inactive");
    const options = await listClinicOptionsAction();
    expect(options.ok && options.data.map((o) => o.id)).toEqual([created.id]);
    const inactive = await listClinicsAction({ status: "inactive" });
    expect(inactive.ok && inactive.data.rows.map((r) => r.id)).toEqual([other.id]);
    const removed = await deleteClinicAction(other.id);
    expect(removed.ok).toBe(true);
    const gone = await getClinicAction(other.id);
    expect(!gone.ok && gone.error.code).toBe("NOT_FOUND");
  });

  it("CNPJ único por escritório → DUPLICATE em cnpj; outro escritório pode repetir", async () => {
    await create({ name: "Clínica A", cnpj: CNPJ });
    const dup = await createClinicAction({ name: "Clínica B", cnpj: CNPJ });
    expect(!dup.ok && dup.error).toMatchObject({
      code: "DUPLICATE",
      fields: { cnpj: CLINIC_CNPJ_TAKEN_MESSAGE },
    });
    const second = await create({ name: "Clínica C" });
    const dupUpdate = await updateClinicAction(second.id, {
      name: "Clínica C",
      cnpj: CNPJ,
    });
    expect(!dupUpdate.ok && dupUpdate.error.code).toBe("DUPLICATE");
    (requireOfficeStaff as jest.Mock).mockResolvedValue(ownerB);
    expect((await createClinicAction({ name: "Clínica B", cnpj: CNPJ })).ok).toBe(true);
    const rest = await CREATE(req(owner, "POST", { name: "Clínica D", cnpj: CNPJ }));
    expect(rest.status).toBe(409);
  });

  it("isolamento: outro escritório não lê, não edita, não exclui; RLS não devolve linhas", async () => {
    const clinic = await create({ name: "Clínica Fictícia" });
    (requireOfficeStaff as jest.Mock).mockResolvedValue(ownerB);
    for (const result of [
      await getClinicAction(clinic.id),
      await updateClinicAction(clinic.id, { name: "Invasão" }),
      await deleteClinicAction(clinic.id),
      await getClinicDependentsAction(clinic.id),
    ])
      expect(!result.ok && result.error.code).toBe("NOT_FOUND");
    const listB = await listClinicsAction({});
    expect(listB.ok && listB.data.total).toBe(0);
    expect((await SHOW(req(ownerB), byId(clinic.id))).status).toBe(404);
    expect((await DELETE(req(ownerB, "DELETE"), byId(clinic.id))).status).toBe(404);
    const [{ name }] = await admin`select name from clinics where id=${clinic.id}`;
    expect(name).toBe("Clínica Fictícia");
  });

  it("REST: verbos, 201/204, validação 422 e papel cliente 403", async () => {
    const created = await CREATE(
      req(owner, "POST", { name: "Clínica REST", cnpj: "11.222.333/0001-81" }),
    );
    expect(created.status).toBe(201);
    const { id } = await created.json();
    const list = await LIST(
      req(owner, "GET", undefined, "?search=rest&page=1&pageSize=20"),
    );
    expect(list.status).toBe(200);
    expect((await list.json()).total).toBe(1);
    const show = await SHOW(req(owner), byId(id));
    expect((await show.json()).cnpj).toBe(CNPJ);
    const put = await PUT(req(owner, "PUT", { name: "Clínica REST 2" }), byId(id));
    expect(put.status).toBe(200);
    expect((await put.json()).name).toBe("Clínica REST 2");
    const invalid = await PUT(req(owner, "PUT", { name: "", email: "x@" }), byId(id));
    expect(invalid.status).toBe(422);
    const deps = await DEPENDENTS(req(owner), byId(id));
    expect(await deps.json()).toEqual({ examPlanItems: 0, examPlans: 0 });
    expect((await LIST(req(client))).status).toBe(403);
    expect((await CREATE(req(client, "POST", { name: "X" }))).status).toBe(403);
    expect((await DELETE(req(client, "DELETE"), byId(id))).status).toBe(403);
    expect((await DELETE(req(owner, "DELETE"), byId(id))).status).toBe(204);
    expect((await SHOW(req(owner), byId(id))).status).toBe(404);
  });

  it("REST: JSON malformado → 422 (não 500) em clínicas, médicos e coordenadores (NOB-110, Q-07)", async () => {
    const broken = (method: string) =>
      new NextRequest("http://localhost/api/v1/clinics", {
        method,
        body: "{ isto não é JSON",
        headers: {
          "content-type": "application/json",
          "x-dev-tenant": owner.tenantId,
          "x-dev-user": owner.userId,
          "x-dev-role": owner.role,
        },
      });
    const id = "00000000-0000-4000-8000-000000000001";
    for (const res of [
      await CREATE(broken("POST")),
      await PUT(broken("PUT"), byId(id)),
      await CREATE_MEDICO(broken("POST")),
      await UPDATE_MEDICO(broken("PUT"), byId(id)),
      await DESIGNATE(broken("POST"), byId(I.companyA)),
      await CLOSE_COORDINATOR(broken("PUT"), byId(id)),
    ]) {
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        error: { message: "Corpo JSON inválido." },
      });
    }
  });

  it("clínica indicada no plano de exames: dependentes e exclusão recusada (IN_USE)", async () => {
    const clinic = await create({ name: "Clínica do Plano" });
    const [plan] = await admin`insert into medical_exam_plans
        (org_id, company_id, version, status, based_on, rules_version, catalog_version, prepared_by)
      values ('org_a', ${I.companyA}, 1, 'draft', '{}'::jsonb, 'r', 'c', 'owner') returning id`;
    await admin`insert into medical_exam_plan_items
        (org_id, company_id, plan_id, exposure_group, procedure_code, origin, rule_id, periodicity,
         exam_types, periodicity_months, clinic_id, created_by, updated_by)
      values ('org_a', ${I.companyA}, ${plan.id}, 'GES A', '0281', 'suggested', 'r1', 'Anual',
        '{admissional,periodic}', 12, ${clinic.id}, 'owner', 'owner'),
        ('org_a', ${I.companyA}, ${plan.id}, 'GES A', '0295', 'suggested', 'r2', 'Anual',
        '{periodic}', 12, ${clinic.id}, 'owner', 'owner')`;
    const deps = await getClinicDependentsAction(clinic.id);
    expect(deps.ok && deps.data).toEqual({ examPlanItems: 2, examPlans: 1 });
    const restDeps = await DEPENDENTS(req(owner), byId(clinic.id));
    expect(await restDeps.json()).toEqual({ examPlanItems: 2, examPlans: 1 });
    const removed = await deleteClinicAction(clinic.id);
    expect(!removed.ok && removed.error.code).toBe("IN_USE");
    expect((await DELETE(req(owner, "DELETE"), byId(clinic.id))).status).toBe(409);
    // Inativar continua permitido; a clínica some só das opções.
    const inactive = await updateClinicAction(clinic.id, {
      name: "Clínica do Plano",
      status: "inactive",
    });
    expect(inactive.ok).toBe(true);
    const [{ n }] =
      await admin`select count(*)::int as n from clinics where id=${clinic.id}`;
    expect(n).toBe(1);
  });

  it("backstop da FK: item invisível à pré-conferência (módulo desligado) ainda barra a exclusão → IN_USE", async () => {
    const clinic = await create({ name: "Clínica Oculta" });
    const [plan] = await admin`insert into medical_exam_plans
        (org_id, company_id, version, status, based_on, rules_version, catalog_version, prepared_by)
      values ('org_a', ${I.companyA}, 1, 'draft', '{}'::jsonb, 'r', 'c', 'owner') returning id`;
    await admin`insert into medical_exam_plan_items
        (org_id, company_id, plan_id, exposure_group, procedure_code, origin, rule_id, periodicity,
         exam_types, clinic_id, created_by, updated_by)
      values ('org_a', ${I.companyA}, ${plan.id}, 'GES A', '0281', 'suggested', 'r1', 'Anual',
        '{admissional}', ${clinic.id}, 'owner', 'owner')`;
    // Com o módulo de Medicina desligado, a RLS esconde o item da conferência prévia.
    await admin`update company_modules set enabled=false where company_id=${I.companyA} and module='medicine'`;
    const deps = await getClinicDependentsAction(clinic.id);
    expect(deps.ok && deps.data).toEqual({ examPlanItems: 0, examPlans: 0 });
    const removed = await deleteClinicAction(clinic.id);
    expect(!removed.ok && removed.error.code).toBe("IN_USE");
    expect((await DELETE(req(owner, "DELETE"), byId(clinic.id))).status).toBe(409);
    const [{ n }] =
      await admin`select count(*)::int as n from clinics where id=${clinic.id}`;
    expect(n).toBe(1);
  });

  it("app_runtime: item do plano não referencia clínica de outro escritório (FK composta + RLS)", async () => {
    const [own] =
      await admin`insert into clinics (org_id, name) values ('org_a', 'Clínica Própria') returning id`;
    const [foreign] =
      await admin`insert into clinics (org_id, name) values ('org_b', 'Clínica de Outro Escritório') returning id`;
    const [plan] = await admin`insert into medical_exam_plans
        (org_id, company_id, version, status, based_on, rules_version, catalog_version, prepared_by)
      values ('org_a', ${I.companyA}, 1, 'draft', '{}'::jsonb, 'r', 'c', 'owner') returning id`;
    const runtime = appRuntimeClient();
    const asOrgA = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'owner', true)`;
        return fn(tx);
      }) as Promise<T>;
    const insertItem = (tx: postgres.TransactionSql, code: string, clinicId: string) =>
      tx`insert into medical_exam_plan_items
          (org_id, company_id, plan_id, exposure_group, procedure_code, origin, rule_id,
           periodicity, exam_types, clinic_id, created_by, updated_by)
        values ('org_a', ${I.companyA}, ${plan.id}, 'GES A', ${code}, 'suggested', 'r1', 'Anual',
          '{admissional}', ${clinicId}, 'owner', 'owner') returning id`;
    try {
      const [{ who }] = await runtime`select current_user as who`;
      expect(who).toBe("app_runtime");
      // RLS: a clínica do outro escritório não aparece para org_a.
      expect(
        await asOrgA((tx) => tx`select id from clinics where id=${foreign.id}`),
      ).toHaveLength(0);
      // Controle: a própria clínica é aceita pelas mesmas policies.
      expect(await asOrgA((tx) => insertItem(tx, "0281", own.id))).toHaveLength(1);
      // FK composta (clinic_id, org_id): a clínica de org_b não casa com o org_id do item.
      await expect(
        asOrgA((tx) => insertItem(tx, "0295", foreign.id)),
      ).rejects.toMatchObject({
        code: "23503",
      });
    } finally {
      await runtime.end({ timeout: 5 });
    }
    const [{ n }] =
      await admin`select count(*)::int as n from medical_exam_plan_items where clinic_id=${foreign.id}`;
    expect(n).toBe(0);
  });
});
