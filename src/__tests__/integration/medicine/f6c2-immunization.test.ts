/**
 * F6c2 (NOB-110, lacuna 8): imunização ocupacional (NR-7 7.3.2 l) contra Postgres efêmero.
 * Requisito só pelo coordenador do PCMSO em vigor (app e banco); equipe registra dose e "não
 * aplicada" (só a categoria); cliente 403; registro só de inclusão (UPDATE/DELETE recusados);
 * anulação (não se anula; uma vez); situação derivada; conta só de Segurança não lê; outro tenant
 * 404; pendências por GES sem nome; guarda do trabalhador e do GES; edição do RH segue livre.
 * Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { deleteEmployee, updateEmployee } from "@/shared/db/repositories/employees";
import { countGesDependents, deleteGes } from "@/shared/db/repositories/ges";
import { deleteCompany } from "@/shared/db/repositories/companies";
import {
  countWorkUnitDependents,
  deleteWorkUnit,
} from "@/shared/db/repositories/work-units";
import {
  getPendingItemGroups as getPendingItems,
  readPending,
} from "@/shared/db/repositories/pending-items";
import type { PendingProviderKey } from "@/shared/domains/platform/pending-providers";

/** M4: o provedor da página de Pendências conta o MESMO que o grupo legado (paridade). */
const providerCounts = (key: PendingProviderKey) =>
  readPending("org_a", "", (r) => r.counts(key));
import { employeeInputSchema } from "@/shared/domains/pgr/employees";
import {
  createImmunizationRequirement,
  getCompanyImmunizationPendencies,
  getEmployeeImmunization,
  getImmunizationRequirement,
  listCompanyImmunizationRequirements,
  recordEmployeeImmunization,
  updateImmunizationRequirement,
  voidImmunizationRecord,
} from "@/shared/server/medicine/immunization-core";
import {
  GET as LIST_REQ,
  POST as CREATE_REQ,
} from "@/app/api/v1/companies/[id]/immunization-requirements/route";
import { PUT as PUT_REQ } from "@/app/api/v1/immunization-requirements/[id]/route";
import {
  GET as LIST_REC,
  POST as CREATE_REC,
} from "@/app/api/v1/employees/[id]/immunization-records/route";
import { POST as VOID } from "@/app/api/v1/immunization-records/[id]/voids/route";
import { GET as PENDENCIES } from "@/app/api/v1/companies/[id]/immunization-pendencies/route";
import { GET as ANNEX_I } from "@/app/api/v1/medicine/annex-i/route";
import { GET as ANNEX_I_ENTRY } from "@/app/api/v1/medicine/annex-i/[id]/route";
import annexIFile from "@/shared/domains/medicine/nr7-annex-i/annex-i.json";
import { adminClient, applyMigrations } from "../_helpers/db";
import { MEDICINE_IDS as M, seedMedicine } from "../_helpers/medicine-seed";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";
import { linkByInvitation } from "../_helpers/professional-link";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const staff: TenantContext = { ...owner, userId: "staff", role: "collaborator" };
const coordinator: TenantContext = { ...owner, userId: "coord", role: "collaborator" };
const other: TenantContext = { ...owner, userId: "other-doc", role: "collaborator" };
const safetyOnly: TenantContext = { ...owner, userId: "safety", role: "collaborator" };
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000c1";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-0000000000c2";
const VACCINE = "Vacina Fictícia EXEMPLO";
const BASIS = "Recomendação fictícia do Ministério da Saúde (documento EXEMPLO).";

const req = (ctx: TenantContext, method = "GET", payload?: unknown) =>
  new NextRequest("http://localhost/api/v1/x", {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const requirementBody = (extra: Record<string, unknown> = {}) => ({
  gesId: I.gesA,
  vaccineName: VACCINE,
  requiredDoses: 2,
  basisReference: BASIS,
  ...extra,
});
const dose = (label: string, on: string) => ({
  kind: "dose",
  vaccineName: VACCINE,
  doseLabel: label,
  administeredOn: on,
  evidenceType: "card_presented",
});

(enabled ? describe : describe.skip)("F6c2 — imunização ocupacional (NOB-110)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
  const today = todayInSaoPaulo();

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
    runtime = (await import("postgres")).default(
      process.env.INTEGRATION_APP_RUNTIME_URL!,
      { max: 1, prepare: false },
    );
  });
  afterAll(async () => {
    process.env = originalEnv;
    await runtime?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    jest.clearAllMocks();
    await seedPgrBase(admin);
    await seedMedicine(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('coord','c@example.test'),('other-doc','x@example.test'),('safety','sa@example.test'),('client','cl@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','coord','collaborator'),('org_a','other-doc','collaborator'),('org_a','safety','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
    await admin`insert into member_access_scopes (org_id, user_id, company_id, area, granted_by)
      values ('org_a', 'safety', ${I.companyA}, 'safety', 'owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '93001', 'physician', 'active'),
      (${OTHER_DOCTOR}, 'org_a', 'Dr. Outro Fictício', '93002', 'physician', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    for (const [medico, user] of [
      [COORDINATOR, "coord"],
      [OTHER_DOCTOR, "other-doc"],
    ])
      await linkByInvitation(owner, medico, {
        userId: user,
        reason: "Vínculo fictício.",
      });
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  const asRuntime = <T>(
    actor: string,
    fn: (tx: postgres.TransactionSql) => Promise<T>,
    org = "org_a",
  ) =>
    runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', ${org}, true)`;
      await tx`select set_config('app.current_actor', ${actor}, true)`;
      return fn(tx);
    }) as Promise<T>;

  it("só o coordenador em vigor cria o requisito (app, REST e banco)", async () => {
    const res = await CREATE_REQ(
      req(coordinator, "POST", requirementBody()),
      params(I.companyA),
    );
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toMatchObject({
      vaccineName: VACCINE,
      requiredDoses: 2,
      boosterMonths: null,
      status: "active",
      authorName: "Dra. Coordenadora Fictícia",
      gesName: "GES A",
    });
    for (const ctx of [staff, owner, other])
      await expect(
        createImmunizationRequirement(
          ctx,
          I.companyA,
          requirementBody({ vaccineName: "Outra Fictícia" }),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      (await CREATE_REQ(req(staff, "POST", requirementBody()), params(I.companyA)))
        .status,
    ).toBe(403);
    expect(
      (await CREATE_REQ(req(client, "POST", requirementBody()), params(I.companyA)))
        .status,
    ).toBe(403);
    // Banco: conta da equipe tentando gravar em nome da coordenadora.
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`insert into occupational_immunization_requirements
          (org_id, company_id, ges_id, vaccine_name, required_doses, basis_reference,
           created_by_medico_id, updated_by_medico_id, created_by, updated_by)
          values ('org_a', ${I.companyA}, ${I.gesA}, 'Outra Fictícia', 1, ${BASIS},
            ${COORDINATOR}, ${COORDINATOR}, 'staff', 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // GES de outra empresa → referência inexistente; vacina repetida ativa no GES → 409.
    await expect(
      createImmunizationRequirement(
        coordinator,
        I.companyA,
        requirementBody({ gesId: I.gesB }),
      ),
    ).rejects.toMatchObject({ code: "FK_NOT_FOUND" });
    await expect(
      createImmunizationRequirement(
        coordinator,
        I.companyA,
        requirementBody({ vaccineName: "vacina ficticia  exemplo" }),
      ),
    ).rejects.toMatchObject({ code: "DUPLICATE" });
    // Listagem: a ação aparece só para o coordenador.
    expect(
      (await listCompanyImmunizationRequirements(coordinator, I.companyA)).canManage,
    ).toBe(true);
    const asStaff = await listCompanyImmunizationRequirements(staff, I.companyA);
    expect(asStaff).toMatchObject({ canManage: false, items: [{ id: created.id }] });
    expect((await LIST_REQ(req(client), params(I.companyA))).status).toBe(403);
  });

  it("alteração e retirada só pelo coordenador; GES e vacina não mudam; sem DELETE", async () => {
    const created = await createImmunizationRequirement(
      coordinator,
      I.companyA,
      requirementBody(),
    );
    const update = {
      requiredDoses: 3,
      boosterMonths: 120,
      basisReference: BASIS,
      status: "active",
    };
    expect((await PUT_REQ(req(staff, "PUT", update), params(created.id))).status).toBe(
      403,
    );
    const updated = await updateImmunizationRequirement(coordinator, created.id, update);
    expect(updated).toMatchObject({ requiredDoses: 3, boosterMonths: 120 });
    // Banco: UPDATE da equipe não alcança a linha; o coordenador não troca a vacina.
    const touched = await asRuntime(
      "staff",
      (
        tx,
      ) => tx`update occupational_immunization_requirements set required_doses = 1, updated_by = 'staff'
        where id = ${created.id} returning id`,
    );
    expect(touched).toHaveLength(0);
    await expect(
      asRuntime(
        "coord",
        (
          tx,
        ) => tx`update occupational_immunization_requirements set vaccine_name = 'Trocada Fictícia', updated_by = 'coord'
          where id = ${created.id}`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      asRuntime(
        "coord",
        (tx) =>
          tx`delete from occupational_immunization_requirements where id = ${created.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    const retired = await updateImmunizationRequirement(coordinator, created.id, {
      ...update,
      status: "retired",
    });
    expect(retired.status).toBe("retired");
    await expect(
      updateImmunizationRequirement(coordinator, created.id, update),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // Retirado libera o mesmo nome para um requisito novo.
    expect(
      (await createImmunizationRequirement(coordinator, I.companyA, requirementBody()))
        .status,
    ).toBe("active");
    // Outro escritório não vê o requisito.
    await expect(getImmunizationRequirement(ownerB, created.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("equipe registra dose e recusa; situação derivada; cliente 403; só inclusão", async () => {
    await createImmunizationRequirement(
      coordinator,
      I.companyA,
      requirementBody({ boosterMonths: 12 }),
    );
    const before = await getEmployeeImmunization(staff, I.employeeA);
    expect(before.situations).toMatchObject([
      { vaccineName: VACCINE, status: "no_record", bucket: "pending" },
    ]);
    expect(before).toMatchObject({ canRecord: true, vaccineOptions: [VACCINE] });
    expect(
      (await CREATE_REC(req(client, "POST", dose("1", today)), params(I.employeeA)))
        .status,
    ).toBe(403);
    expect((await LIST_REC(req(client), params(I.employeeA))).status).toBe(403);
    const res = await CREATE_REC(
      req(staff, "POST", dose("1", "2025-01-10")),
      params(I.employeeA),
    );
    expect(res.status).toBe(201);
    expect((await res.json()).situations[0]).toMatchObject({
      status: "incomplete",
      primaryDoses: 1,
    });
    // O clínico (coordenador) também registra.
    const complete = await recordEmployeeImmunization(
      coordinator,
      I.employeeA,
      dose("2", "2025-02-10"),
    );
    expect(complete.situations[0]).toMatchObject({
      status: "booster_due",
      bucket: "overdue",
      nextDueOn: "2026-02-10",
    });
    // Vacina sem requisito, data futura e campo clínico são recusados.
    await expect(
      recordEmployeeImmunization(staff, I.employeeA, {
        ...dose("1", today),
        vaccineName: "Sem Requisito Fictícia",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      recordEmployeeImmunization(staff, I.employeeA, dose("3", "2999-01-01")),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      recordEmployeeImmunization(staff, I.employeeA, {
        kind: "not_administered",
        vaccineName: VACCINE,
        reason: "medical_reason",
        detail: "alergia",
      }),
    ).rejects.toMatchObject({ name: "ZodError" });
    const declined = await recordEmployeeImmunization(staff, I.employeeA, {
      kind: "not_administered",
      vaccineName: VACCINE,
      reason: "declined",
    });
    expect(declined.situations[0]).toMatchObject({
      status: "not_administered",
      notAdministeredReason: "declined",
    });
    // Banco: data futura recusada; UPDATE e DELETE sem privilégio.
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`insert into occupational_immunization_records
          (org_id, company_id, employee_id, vaccine_name, kind, dose_label, administered_on, evidence_type, recorded_by)
          values ('org_a', ${I.companyA}, ${I.employeeA}, ${VACCINE}, 'dose', '3', '2999-01-01', 'declared', 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    const recordId = declined.records[0].id;
    await expect(
      asRuntime(
        "staff",
        (tx) =>
          tx`update occupational_immunization_records set kind = 'dose' where id = ${recordId}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`delete from occupational_immunization_records where id = ${recordId}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Nenhum campo clínico no JSON: só as chaves do contrato.
    const json = JSON.stringify(
      await (await LIST_REC(req(staff), params(I.employeeA))).json(),
    );
    expect(json).not.toMatch(/alergia|diagn|cid|"detail"|"note"/i);
  });

  it("anulação: corrige sem UPDATE, não se anula, uma vez só", async () => {
    await createImmunizationRequirement(
      coordinator,
      I.companyA,
      requirementBody({ requiredDoses: 1 }),
    );
    const view = await recordEmployeeImmunization(
      staff,
      I.employeeA,
      dose("1", "2026-01-10"),
    );
    expect(view.situations[0].status).toBe("up_to_date");
    const target = view.records[0];
    const res = await VOID(
      req(staff, "POST", { reason: "Data digitada errada." }),
      params(target.id),
    );
    expect(res.status).toBe(201);
    const after = await res.json();
    expect(after.situations[0].status).toBe("no_record");
    expect(after.records.find((r: { id: string }) => r.id === target.id)).toMatchObject({
      voided: true,
      canVoid: false,
    });
    expect(
      (
        await VOID(
          req(staff, "POST", { reason: "Segunda anulação fictícia." }),
          params(target.id),
        )
      ).status,
    ).toBe(409);
    const voidRow = after.records.find((r: { kind: string }) => r.kind === "voided");
    await expect(
      voidImmunizationRecord(staff, voidRow.id, {
        reason: "Anular a anulação fictícia.",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // Banco: anulação de anulação recusada pelo gatilho; motivo com CID recusado.
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`insert into occupational_immunization_records
          (org_id, company_id, employee_id, vaccine_name, kind, voids_id, void_reason, recorded_by)
          values ('org_a', ${I.companyA}, ${I.employeeA}, ${VACCINE}, 'voided', ${voidRow.id}, 'Motivo fictício longo.', 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      voidImmunizationRecord(staff, target.id, { reason: "Relato de J45 fictício." }),
    ).rejects.toMatchObject({ name: "ZodError" });
  });

  it("conta só de Segurança, empresa sem Medicina e outro tenant não leem os registros", async () => {
    await createImmunizationRequirement(coordinator, I.companyA, requirementBody());
    await recordEmployeeImmunization(staff, I.employeeA, dose("1", "2026-01-10"));
    await expect(getEmployeeImmunization(safetyOnly, I.employeeA)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const hidden = await asRuntime(
      "safety",
      (tx) => tx`select id from occupational_immunization_records`,
    );
    expect(hidden).toHaveLength(0);
    // Empresa A3: Medicina desligada.
    await expect(getEmployeeImmunization(staff, M.employeeA3)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(getEmployeeImmunization(ownerB, I.employeeA)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const crossTenant = await asRuntime(
      "owner-b",
      (tx) => tx`select id from occupational_immunization_records`,
      "org_b",
    );
    expect(crossTenant).toHaveLength(0);
    await expect(
      listCompanyImmunizationRequirements(ownerB, I.companyA),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("pendências por GES sem nome, no painel e em /pending-items", async () => {
    await createImmunizationRequirement(
      coordinator,
      I.companyA,
      requirementBody({ requiredDoses: 1 }),
    );
    const res = await PENDENCIES(req(staff), params(I.companyA));
    expect(res.status).toBe(200);
    const panel = await res.json();
    expect(panel).toMatchObject({
      items: [
        {
          gesId: I.gesA,
          gesName: "GES A",
          workers: 1,
          pending: 1,
          workersWithPendency: 1,
        },
      ],
      totals: { workersWithPendency: 1 },
    });
    expect(JSON.stringify(panel)).not.toContain("Func A");
    const pending = await getPendingItems("org_a");
    expect(pending.immunizationPendingTotal).toBe(1);
    expect(await providerCounts("immunization_pending")).toMatchObject({
      ok: true,
      value: { count: 1, overdue: pending.immunizationOverdueTotal, focus: I.companyA },
    });
    expect(pending.immunizationPending[0]).toMatchObject({
      href: `/companies/${I.companyA}/immunization`,
      overdue: false,
    });
    expect(JSON.stringify(pending.immunizationPending)).not.toMatch(/Func A|Vacina/);
    await recordEmployeeImmunization(staff, I.employeeA, dose("1", "2026-01-10"));
    expect((await getPendingItems("org_a")).immunizationPendingTotal).toBe(0);
    expect(await providerCounts("immunization_pending")).toEqual({
      ok: true,
      value: { count: 0, overdue: 0 },
    });
    expect(
      (await getCompanyImmunizationPendencies(staff, I.companyA)).totals
        .workersWithPendency,
    ).toBe(0);
    // Desligado não conta.
    await admin`update employees set status = 'dismissed' where id = ${I.employeeA}`;
    expect(
      (await getCompanyImmunizationPendencies(staff, I.companyA)).items[0].workers,
    ).toBe(0);
  });

  it("guarda: trabalhador com registro não sai; edição do RH segue", async () => {
    await createImmunizationRequirement(coordinator, I.companyA, requirementBody());
    expect((await countGesDependents("org_a", I.gesA)).immunizationRequirements).toBe(1);
    await recordEmployeeImmunization(staff, I.employeeA, dose("1", "2026-01-10"));
    // A edição do RH (troca de GES, sem membro no banco) não é bloqueada pela imunização.
    const updated = await updateEmployee(
      "org_a",
      I.employeeA,
      employeeInputSchema.parse({
        companyId: I.companyA,
        fullName: "Func A",
        cpf: "12345678901",
      }),
    );
    expect(updated?.gesId).toBeNull();
    await expect(deleteEmployee("org_a", I.employeeA)).rejects.toMatchObject({
      code: "IN_USE",
    });
    // Sem GES, nenhum requisito se aplica; o histórico continua visível.
    const view = await getEmployeeImmunization(staff, I.employeeA);
    expect(view).toMatchObject({ situations: [], canRecord: false });
    expect(view.records).toHaveLength(1);
  });

  // Revisão P2: o requisito é configuração do programa (cai com o GES); a guarda de saúde são os
  // registros de dose. Empresa própria por cenário, sem exames, para isolar o caminho.
  const setOf = (n: number) => {
    const id = (k: string) => `cccccccc-000${n}-4000-8000-00000000000${k}`;
    return { company: id("1"), unit: id("2"), ges: id("3"), employee: id("4") };
  };
  const seedSet = async (n: number) => {
    const c = setOf(n);
    await admin`insert into companies (id, org_id, razao_social) values (${c.company}, 'org_a', ${`EXEMPLO Empresa C${n}`})`;
    await admin`insert into company_modules (org_id, company_id, module, enabled) values ('org_a', ${c.company}, 'medicine', true), ('org_a', ${c.company}, 'pgr', true)`;
    await admin`insert into work_units (id, org_id, company_id, name, description) values (${c.unit}, 'org_a', ${c.company}, 'WU C', 'desc')`;
    await admin`insert into ges (id, org_id, company_id, work_unit_id, name) values (${c.ges}, 'org_a', ${c.company}, ${c.unit}, 'GES C')`;
    await admin`insert into employees (id, org_id, company_id, ges_id, full_name, cpf) values (${c.employee}, 'org_a', ${c.company}, ${c.ges}, 'EXEMPLO Func C', ${`0000000010${n}`})`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by) values ('org_a', ${c.company}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    await createImmunizationRequirement(coordinator, c.company, {
      ...requirementBody(),
      gesId: c.ges,
    });
    return c;
  };
  const withDose = async (n: number) => {
    const c = await seedSet(n);
    await recordEmployeeImmunization(staff, c.employee, dose("1", "2026-01-10"));
    return c;
  };
  const requirementsOf = async (gesId: string) =>
    (
      await admin`select count(*)::int as n from occupational_immunization_requirements where ges_id = ${gesId} and retired_at is null`
    )[0].n;
  const recordsOf = async (employeeId: string) =>
    (
      await admin`select count(*)::int as n from occupational_immunization_records where employee_id = ${employeeId}`
    )[0].n;

  it("§13 resíduo 4: o registro de imunização conta como último registro de saúde (guarda)", async () => {
    // Trabalhador sem nenhum outro registro de saúde: só a imunização pode contar.
    const worker = "aaaaaaaa-0000-4000-8000-00000000e013";
    await admin`insert into employees (id, org_id, company_id, ges_id, full_name, cpf)
      values (${worker}, 'org_a', ${I.companyA}, ${I.gesA}, 'Trabalhador Fictício 13', '39053344705')`;
    await createImmunizationRequirement(coordinator, I.companyA, requirementBody());
    const last = async () =>
      (
        await asRuntime(
          "owner",
          (tx) =>
            tx`select public.health_record_last_activity('org_a', ${worker}::uuid)::text as d,
              (now() at time zone 'America/Sao_Paulo')::date::text as today`,
        )
      )[0] as { d: string | null; today: string };
    expect((await last()).d).toBeNull();
    await recordEmployeeImmunization(staff, worker, dose("1", "2020-01-10"));
    // O registro é um ato no prontuário: a data do registro conta, não só a da aplicação.
    const after = await last();
    expect(after.d).toBe(after.today);
  });

  it("revisão P2: GES sem doses sai e o requisito é retirado; unidade e empresa com inventário ficam", async () => {
    const g = await seedSet(1);
    expect(await countGesDependents("org_a", g.ges)).toMatchObject({
      immunizationRequirements: 1,
      immunizationRecords: 0,
      healthRecordsMayBeHidden: 0,
    });
    await expect(deleteGes("org_a", g.ges)).resolves.toBe(true);
    expect(await requirementsOf(g.ges)).toBe(0);

    const u = await seedSet(2);
    expect(await countWorkUnitDependents("org_a", u.unit)).toMatchObject({
      ges: 1,
      immunizationRecords: 0,
      healthRecordsMayBeHidden: 0,
    });
    await expect(deleteWorkUnit("org_a", u.unit)).rejects.toMatchObject({
      code: "IN_USE",
    });
    expect(await requirementsOf(u.ges)).toBe(1);

    const c = await seedSet(3);
    await expect(deleteCompany("org_a", c.company)).rejects.toMatchObject({
      code: "IN_USE",
    });
    expect(await requirementsOf(c.ges)).toBe(1);
  });

  it("revisão P2: com doses, GES, unidade e empresa → IN_USE citando registros de imunização", async () => {
    const g = await withDose(4);
    expect(await countGesDependents("org_a", g.ges)).toMatchObject({
      immunizationRecords: 1,
    });
    await expect(deleteGes("org_a", g.ges)).rejects.toMatchObject({
      code: "IN_USE",
      message: expect.stringMatching(/registros de imunização/),
    });

    const u = await withDose(5);
    expect(await countWorkUnitDependents("org_a", u.unit)).toMatchObject({
      immunizationRecords: 1,
    });
    await expect(deleteWorkUnit("org_a", u.unit)).rejects.toMatchObject({
      code: "IN_USE",
      message: expect.stringMatching(/registros de imunização/),
    });

    const c = await withDose(6);
    await expect(deleteCompany("org_a", c.company)).rejects.toMatchObject({
      code: "IN_USE",
      message: expect.stringMatching(/registros de imunização/),
    });
    for (const set of [g, u, c]) {
      expect(await requirementsOf(set.ges)).toBe(1);
      expect(await recordsOf(set.employee)).toBe(1);
    }
  });

  it("revisão P2: Medicina desligada esconde os registros → aviso nos dependentes", async () => {
    const c = await withDose(7);
    await admin`update company_modules set enabled = false where company_id = ${c.company} and module = 'medicine'`;
    expect(await countGesDependents("org_a", c.ges)).toMatchObject({
      immunizationRecords: 0,
      healthRecordsMayBeHidden: 1,
    });
    expect(await countWorkUnitDependents("org_a", c.unit)).toMatchObject({
      healthRecordsMayBeHidden: 1,
    });
    // A FK RESTRICT do registro continua barrando a empresa, mesmo sem a Medicina.
    await expect(deleteCompany("org_a", c.company)).rejects.toMatchObject({
      code: "IN_USE",
    });
  });

  it("revisão P2: outra FK RESTRICT na unidade vira IN_USE (antes FK_NOT_FOUND 422)", async () => {
    const c = await seedSet(8);
    await admin`create table public.f6c2_probe_restrict (work_unit_id uuid not null references public.work_units(id) on delete restrict)`;
    try {
      await admin`insert into public.f6c2_probe_restrict values (${c.unit})`;
      await expect(deleteWorkUnit("org_a", c.unit)).rejects.toMatchObject({
        code: "IN_USE",
      });
    } finally {
      await admin`drop table public.f6c2_probe_restrict`;
    }
  });

  it("Anexo I da NR-7 (lacuna 7): REST só leitura com fonte e SHA-256; cliente 403; id inexistente 404", async () => {
    const at = (path: string, ctx: TenantContext) =>
      new NextRequest(`http://localhost${path}`, {
        headers: {
          "x-dev-tenant": ctx.tenantId,
          "x-dev-user": ctx.userId,
          "x-dev-role": ctx.role,
        },
      });
    const list = await ANNEX_I(at("/api/v1/medicine/annex-i?quadro=1&page=1", staff));
    expect(list.status).toBe(200);
    const body = await list.json();
    expect(body.source).toMatchObject({
      sha256: annexIFile.sha256,
      url: annexIFile.url,
      status: annexIFile.status,
      count: annexIFile.count,
    });
    expect(body.total).toBe(
      annexIFile.entries.filter((e: { quadro: number }) => e.quadro === 1).length,
    );
    for (const row of body.rows)
      expect(row.selectable).toBe(row.verification === "verified");
    expect((await ANNEX_I(at("/api/v1/medicine/annex-i?quadro=3", staff))).status).toBe(
      422,
    );
    expect((await ANNEX_I(at("/api/v1/medicine/annex-i", client))).status).toBe(403);
    expect(
      (
        await ANNEX_I_ENTRY(
          at("/api/v1/medicine/annex-i/q9-999", staff),
          params("q9-999"),
        )
      ).status,
    ).toBe(404);
  });
});
