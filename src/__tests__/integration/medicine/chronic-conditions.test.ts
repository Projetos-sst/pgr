/**
 * Condições crônicas no prontuário segregado (NOB-143) contra Postgres efêmero:
 * - CRUD pelo médico examinador e pelo coordenador vinculado, com histórico e trilha sem conteúdo;
 * - periodicidade sugerida só vale confirmada por médico; mudar o valor desfaz a confirmação;
 * - owner, colaborador, médico sem relação e cliente recusados no servidor, na action e no REST;
 * - SQL direto como `app_runtime`: RH vê zero linhas, escrita forjada e DELETE recusados;
 * - outro tenant, módulo Medicina desligado e guarda do funcionário (IN_USE).
 * Dados fictícios.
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
import { todayInSaoPaulo } from "@/shared/dates";
import { addDays } from "@/shared/domains/medicine/nr7-schedule-rules";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { deleteEmployee } from "@/shared/db/repositories/employees";
import {
  confirmChronicPeriodicity,
  createChronicCondition,
  getChronicCondition,
  listChronicConditions,
  updateChronicCondition,
} from "@/shared/server/medicine/chronic-conditions-core";
import {
  addClinicalNote,
  listClinicalAccessEvents,
} from "@/shared/server/medicine/clinical-record-core";
import {
  createChronicConditionAction,
  listChronicConditionsAction,
} from "@/shared/server/actions/medicine/chronic-conditions";
import {
  GET as LIST,
  POST as CREATE,
} from "@/app/api/v1/health-exams/[id]/chronic-conditions/route";
import {
  GET as SHOW,
  PUT as UPDATE,
} from "@/app/api/v1/health-exams/[id]/chronic-conditions/[conditionId]/route";
import { POST as CONFIRM } from "@/app/api/v1/health-exams/[id]/chronic-conditions/[conditionId]/periodicity-confirmation/route";
import { GET as SHOW_EXAM } from "@/app/api/v1/health-exams/[id]/route";
import { GET as ACCESS_EVENTS } from "@/app/api/v1/health-exams/[id]/clinical-access-events/route";
import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";
import { linkByInvitation as link } from "../_helpers/professional-link";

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
const examiner: TenantContext = { ...owner, userId: "examiner", role: "collaborator" };
const other: TenantContext = { ...owner, userId: "other-doc", role: "collaborator" };
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000081";
const EXAMINER = "aaaaaaaa-0000-4000-8000-000000000082";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-000000000083";
const MARK = "EXEMPLO-CONDICAO-CRONICA-SIGILOSA";
// NOB-110 F2c (0111): o examinador só acessa com exame não anulado dos últimos 30 dias; as datas
// fixas antigas (2026-10-20, 2026-11-20) saíram da janela. Datas relativas a hoje (São Paulo).
const daysAgo = (n: number) => addDays(todayInSaoPaulo(), -n);

const req = (ctx: TenantContext, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/health-exams", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const params2 = (id: string, conditionId: string) => ({
  params: Promise.resolve({ id, conditionId }),
});

(enabled ? describe : describe.skip)("Condições crônicas no prontuário (NOB-143)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('coord','c@example.test'),('examiner','e@example.test'),('other-doc','x@example.test'),('client','cl@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','coord','collaborator'),('org_a','examiner','collaborator'),('org_a','other-doc','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '90001', 'physician', 'active'),
      (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '90002', 'physician', 'active'),
      (${OTHER_DOCTOR}, 'org_a', 'Dra. Outra Fictícia', '90003', 'physician', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    await link(owner, COORDINATOR, { userId: "coord", reason: "Coordenadora fictícia." });
    await link(owner, EXAMINER, { userId: "examiner", reason: "Examinador fictício." });
    await link(owner, OTHER_DOCTOR, {
      userId: "other-doc",
      reason: "Médica sem relação.",
    });
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  const newExam = () =>
    createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: daysAgo(10),
      aptitude: "fit",
      clinicalExamModality: "in_person",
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

  it("examinador e coordenador: CRUD, histórico, periodicidade só confirmada e trilha sem conteúdo", async () => {
    const exam = await newExam();
    const created = await createChronicCondition(examiner, exam.id, {
      description: `${MARK} hipertensão fictícia`,
      icd10Code: "i10",
      diagnosedOn: "2020-05-10",
      followUpPeriodicityMonths: 6,
    });
    expect(created).toMatchObject({
      icd10Code: "I10",
      status: "active",
      createdByName: "Dr. Examinador Fictício",
      followUpPeriodicity: {
        suggestedMonths: 6,
        confirmed: false,
        effectiveMonths: null,
      },
    });

    const listed = await listChronicConditions(coordinator, exam.id);
    expect(listed.basis).toBe("coordinator");
    expect(listed.conditions.map((c) => c.id)).toEqual([created.id]);

    // Confirmação: só o valor registrado; depois vale.
    await expect(
      confirmChronicPeriodicity(coordinator, exam.id, created.id, {
        followUpPeriodicityMonths: 12,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const confirmed = await confirmChronicPeriodicity(coordinator, exam.id, created.id, {
      followUpPeriodicityMonths: 6,
    });
    expect(confirmed.followUpPeriodicity).toMatchObject({
      confirmed: true,
      effectiveMonths: 6,
      confirmedByName: "Dra. Coordenadora Fictícia",
    });

    // Editar sem mudar o valor mantém a confirmação; mudar desfaz.
    const kept = await updateChronicCondition(examiner, exam.id, created.id, {
      description: `${MARK} hipertensão fictícia`,
      icd10Code: "I10",
      status: "controlled",
      followUpPeriodicityMonths: 6,
    });
    expect(kept).toMatchObject({
      status: "controlled",
      followUpPeriodicity: { confirmed: true, effectiveMonths: 6 },
    });
    const changed = await updateChronicCondition(examiner, exam.id, created.id, {
      description: `${MARK} hipertensão fictícia`,
      status: "controlled",
      followUpPeriodicityMonths: 3,
    });
    expect(changed.followUpPeriodicity).toEqual({
      suggestedMonths: 3,
      confirmed: false,
      confirmedAt: null,
      confirmedByName: null,
      effectiveMonths: null,
    });
    expect(changed.updatedByName).toBe("Dr. Examinador Fictício");

    const detail = await getChronicCondition(examiner, exam.id, created.id);
    expect(detail.events.map((e) => e.kind)).toEqual([
      "created",
      "periodicity_confirmed",
      "updated",
      "updated",
    ]);
    expect(detail.events[3].snapshot).toMatchObject({
      followUpPeriodicityMonths: 3,
      periodicityConfirmed: false,
    });

    // Sem sugestão: nada a confirmar.
    const bare = await createChronicCondition(coordinator, exam.id, {
      description: "Outra condição fictícia",
    });
    await expect(
      confirmChronicPeriodicity(coordinator, exam.id, bare.id, {
        followUpPeriodicityMonths: 6,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      createChronicCondition(examiner, exam.id, {
        description: "X",
        icd10Code: "diabetes",
      }),
    ).rejects.toMatchObject({ name: "ZodError" });

    // Trilha do prontuário: leituras e gravações ficam registradas, sem conteúdo, mas o owner não
    // as vê (revelariam a doença crônica) — nem no servidor, nem no REST, nem direto no banco.
    const [{ n }] = await admin<{ n: number }[]>`
      select count(*)::int as n from clinical_record_access_events
      where action in ('chronic_read','chronic_recorded')`;
    expect(n).toBeGreaterThanOrEqual(7);
    await addClinicalNote(examiner, exam.id, { content: "Observação comum fictícia." });
    const trail = await listClinicalAccessEvents(owner, exam.id);
    expect(trail.map((e) => e.action)).toContain("note_added");
    expect(trail.map((e) => e.action)).not.toEqual(
      expect.arrayContaining(["chronic_read"]),
    );
    expect(trail.map((e) => e.action)).not.toEqual(
      expect.arrayContaining(["chronic_recorded"]),
    );
    expect(JSON.stringify(trail)).not.toMatch(/chronic|crônic/i);
    expect(JSON.stringify(trail)).not.toContain(MARK);
    const rest = await ACCESS_EVENTS(req(owner), params(exam.id));
    expect(rest.status).toBe(200);
    expect(JSON.stringify(await rest.json())).not.toMatch(/chronic|crônic/i);
    const chronicSeenBy = (actor: string) =>
      asRuntime(
        actor,
        (tx) =>
          tx`select count(*)::int as n from clinical_record_access_events where action in ('chronic_read','chronic_recorded')`,
      ).then((rows) => (rows as unknown as { n: number }[])[0].n);
    expect(await chronicSeenBy("owner")).toBe(0);
    expect(await chronicSeenBy("staff")).toBe(0);
    // A própria conta do médico vê as suas ações.
    expect(await chronicSeenBy("examiner")).toBeGreaterThan(0);
  });

  it("owner, colaborador, médico sem relação, cliente e outro tenant: recusados no servidor, na action e no REST", async () => {
    const exam = await newExam();
    const row = await createChronicCondition(examiner, exam.id, {
      description: `${MARK} condição fictícia`,
      followUpPeriodicityMonths: 12,
    });
    for (const ctx of [owner, staff, other]) {
      await expect(listChronicConditions(ctx, exam.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(getChronicCondition(ctx, exam.id, row.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        createChronicCondition(ctx, exam.id, { description: "Tentativa fictícia." }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        updateChronicCondition(ctx, exam.id, row.id, { description: "Tentativa." }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        confirmChronicPeriodicity(ctx, exam.id, row.id, {
          followUpPeriodicityMonths: 12,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(listChronicConditions(ownerB, exam.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    (requireOfficeStaff as jest.Mock).mockResolvedValue(owner);
    const denied = await listChronicConditionsAction(exam.id);
    expect(denied).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    expect(JSON.stringify(denied)).not.toContain(MARK);
    (requireOfficeStaff as jest.Mock).mockResolvedValue(examiner);
    expect((await listChronicConditionsAction(exam.id)).ok).toBe(true);
    expect(
      (await createChronicConditionAction(exam.id, { description: "Pela action." })).ok,
    ).toBe(true);

    const p = params(exam.id);
    const p2 = params2(exam.id, row.id);
    for (const ctx of [owner, staff, other, client]) {
      const res = await LIST(req(ctx), p);
      expect(res.status).toBe(403);
      expect(JSON.stringify(await res.json())).not.toContain(MARK);
      expect((await SHOW(req(ctx), p2)).status).toBe(403);
      expect((await CREATE(req(ctx, "POST", { description: "x" }), p)).status).toBe(403);
      expect((await UPDATE(req(ctx, "PUT", { description: "x" }), p2)).status).toBe(403);
      expect(
        (await CONFIRM(req(ctx, "POST", { followUpPeriodicityMonths: 12 }), p2)).status,
      ).toBe(403);
    }
    expect((await LIST(req(ownerB), p)).status).toBe(404);
    // O cadastro do exame (visível ao RH) não carrega nada das condições.
    const examRes = await SHOW_EXAM(req(staff), p);
    expect(examRes.status).toBe(200);
    expect(JSON.stringify(await examRes.json())).not.toContain(MARK);

    const ok = await LIST(req(coordinator), p);
    expect(ok.status).toBe(200);
    expect(JSON.stringify(await ok.json())).toContain(MARK);
    const created = await CREATE(
      req(coordinator, "POST", { description: "Pelo REST, fictício." }),
      p,
    );
    expect(created.status).toBe(201);
    expect((await SHOW(req(examiner), p2)).status).toBe(200);
    expect(
      (
        await UPDATE(
          req(examiner, "PUT", {
            description: "Pelo REST.",
            followUpPeriodicityMonths: 99,
          }),
          p2,
        )
      ).status,
    ).toBe(422);
    expect(
      (await CONFIRM(req(coordinator, "POST", { followUpPeriodicityMonths: 12 }), p2))
        .status,
    ).toBe(200);
    expect(
      (await CONFIRM(req(coordinator, "POST", { followUpPeriodicityMonths: 6 }), p2))
        .status,
    ).toBe(422);
  });

  it("SQL direto com app_runtime: RH vê zero linhas; escrita forjada, DELETE e confirmação alheia recusados", async () => {
    const exam = await newExam();
    const row = await createChronicCondition(examiner, exam.id, {
      description: `${MARK} condição fictícia`,
      followUpPeriodicityMonths: 6,
    });
    const count = (actor: string, table: string, org = "org_a") =>
      asRuntime(
        actor,
        (tx) => tx.unsafe(`select count(*)::int as n from ${table}`),
        org,
      ).then((rows) => (rows as unknown as { n: number }[])[0].n);
    for (const table of [
      "employee_chronic_conditions",
      "employee_chronic_condition_events",
    ]) {
      expect(await count("examiner", table)).toBe(1);
      expect(await count("coord", table)).toBe(1);
      for (const actor of ["owner", "staff", "client", "other-doc", ""])
        expect(await count(actor, table)).toBe(0);
      expect(await count("owner-b", table, "org_b")).toBe(0);
    }

    // Inclusão como owner ou em nome de outro médico → recusada pela RLS.
    for (const [actor, medico] of [
      ["owner", EXAMINER],
      ["staff", EXAMINER],
      ["other-doc", OTHER_DOCTOR],
      ["examiner", COORDINATOR],
    ] as const) {
      await expect(
        asRuntime(
          actor,
          (tx) =>
            tx`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
              values ('org_a', ${I.companyA}, ${I.employeeA}, 'Forjada.', 'active', ${medico}, ${actor}, ${medico}, ${actor})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    }
    // Inclusão já confirmada → recusada (a confirmação é ato separado).
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, follow_up_periodicity_months, periodicity_confirmed_by, periodicity_confirmed_by_medico_id, periodicity_confirmed_at, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
            values ('org_a', ${I.companyA}, ${I.employeeA}, 'Forjada.', 'active', 6, 'examiner', ${EXAMINER}, now(), ${EXAMINER}, 'examiner', ${EXAMINER}, 'examiner')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Owner tentando alterar: nenhuma linha visível, nada muda.
    await asRuntime(
      "owner",
      (tx) =>
        tx`update employee_chronic_conditions set notes = 'Forjada.', updated_by = 'owner'`,
    );
    // Sem DELETE e colunas de identidade imutáveis, mesmo para o médico.
    await expect(
      asRuntime("examiner", (tx) => tx`delete from employee_chronic_conditions`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime("examiner", (tx) => tx`delete from employee_chronic_condition_events`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`update employee_chronic_conditions set employee_id = ${I.employeeA}, updated_by = 'examiner'`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Confirmação em nome de outra conta → recusada (trigger).
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`update employee_chronic_conditions set periodicity_confirmed_by = 'coord', periodicity_confirmed_by_medico_id = ${COORDINATOR}, periodicity_confirmed_at = now(), updated_by = 'examiner', updated_by_medico_id = ${EXAMINER} where id = ${row.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Mudar a periodicidade mantendo a confirmação → recusado (trigger).
    await confirmChronicPeriodicity(examiner, exam.id, row.id, {
      followUpPeriodicityMonths: 6,
    });
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`update employee_chronic_conditions set follow_up_periodicity_months = 24, updated_by = 'examiner', updated_by_medico_id = ${EXAMINER} where id = ${row.id}`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    const [stored] = await admin`select notes, follow_up_periodicity_months as m,
      periodicity_confirmed_by as by from employee_chronic_conditions where id = ${row.id}`;
    expect(stored).toEqual({ notes: null, m: 6, by: "examiner" });
  });

  it("módulo desligado, coordenador encerrado e guarda do funcionário", async () => {
    const exam = await newExam();
    await createChronicCondition(examiner, exam.id, {
      description: "Condição fictícia.",
    });

    await admin`update company_modules set enabled=false where company_id=${I.companyA} and module='medicine'`;
    await expect(listChronicConditions(examiner, exam.id)).rejects.toMatchObject({
      code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/),
    });
    const hidden = await asRuntime(
      "examiner",
      (tx) => tx`select count(*)::int as n from employee_chronic_conditions`,
    );
    expect((hidden as unknown as { n: number }[])[0].n).toBe(0);
    await admin`update company_modules set enabled=true where company_id=${I.companyA} and module='medicine'`;

    // Designação encerrada: o coordenador perde o acesso; o examinador mantém.
    await admin`update pcmso_coordinator_assignments set ends_on = '2026-01-31', end_reason = 'Troca fictícia.' where medico_id = ${COORDINATOR}`;
    await expect(listChronicConditions(coordinator, exam.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect((await listChronicConditions(examiner, exam.id)).conditions).toHaveLength(1);

    // Funcionário com condição registrada não é apagado (guarda do prontuário).
    await expect(deleteEmployee("org_a", I.employeeA)).rejects.toMatchObject({
      code: "IN_USE",
    });
  });

  it("segregação por empresa e perda de acesso: examinador de outra empresa, vínculo e identidade revogados", async () => {
    const COMPANY_A2 = "11111111-1111-4111-8111-1111111111c2";
    const EXAMINER_A2 = "aaaaaaaa-0000-4000-8000-000000000084";
    await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_A2}, 'org_a', '33444555000166', 'A2 Ltda')`;
    await admin`insert into company_modules (org_id, company_id, module, enabled) values ('org_a', ${COMPANY_A2}, 'medicine', true)`;
    await admin`insert into users (id,email) values ('examiner-a2','e2@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','examiner-a2','collaborator')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${EXAMINER_A2}, 'org_a', 'Dr. Examinador A2 Fictício', '90004', 'physician', 'active')`;
    await link(owner, EXAMINER_A2, { userId: "examiner-a2", reason: "Examinador A2." });
    const examinerA2: TenantContext = {
      ...owner,
      userId: "examiner-a2",
      role: "collaborator",
    };

    // Condição registrada na empresa A, pelo exame feito em A.
    const examA = await newExam();
    const row = await createChronicCondition(examiner, examA.id, {
      description: `${MARK} condição da empresa A`,
    });
    // O trabalhador passa para a empresa A2 e faz exame lá com outro examinador.
    await admin`update employees set company_id = ${COMPANY_A2}, ges_id = null, job_role_id = null where id = ${I.employeeA}`;
    const examA2 = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER_A2,
      examType: "periodic",
      performedAt: daysAgo(5),
      aptitude: "fit",
      clinicalExamModality: "in_person",
    });
    // Pelo exame de A2 ele não vê a condição de A; pelo exame de A não tem acesso; no banco, zero.
    expect((await listChronicConditions(examinerA2, examA2.id)).conditions).toEqual([]);
    await expect(listChronicConditions(examinerA2, examA.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      getChronicCondition(examinerA2, examA2.id, row.id),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const seen = await asRuntime(
      "examiner-a2",
      (tx) => tx`select count(*)::int as n from employee_chronic_conditions`,
    );
    expect((seen as unknown as { n: number }[])[0].n).toBe(0);
    // O examinador de A continua vendo pela empresa A (MED-07).
    expect((await listChronicConditions(examiner, examA.id)).conditions).toHaveLength(1);

    const examinerRows = () =>
      asRuntime(
        "examiner",
        (tx) => tx`select count(*)::int as n from employee_chronic_conditions`,
      ).then((rows) => (rows as unknown as { n: number }[])[0].n);
    // Vínculo revogado: perde o acesso (servidor e banco); restaurado, volta.
    await admin`update medico_user_links set revoked_at=now(), revoked_by='owner', revoke_reason='Saída fictícia.' where medico_id=${EXAMINER}`;
    await expect(listChronicConditions(examiner, examA.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(await examinerRows()).toBe(0);
    await admin`update medico_user_links set revoked_at=null, revoked_by=null, revoke_reason=null where medico_id=${EXAMINER}`;
    expect(await examinerRows()).toBe(1);
    // Identidade revogada: perde o acesso.
    await admin`insert into professional_identity_review_events (org_id, kind, verification_id, reason, actor_user_id)
      select org_id, 'revoked', id, 'Revogação fictícia de teste.', 'platform-verifier-test'
      from professional_identity_verifications where user_id = 'examiner'`;
    await expect(listChronicConditions(examiner, examA.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      updateChronicCondition(examiner, examA.id, row.id, { description: "Tentativa." }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await examinerRows()).toBe(0);
  });
});
