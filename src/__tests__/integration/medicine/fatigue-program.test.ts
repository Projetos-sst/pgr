/**
 * Programa de fadiga (NOB-142) contra Postgres efêmero:
 * - o coordenador configura, escreve e publica o questionário; a versão publicada é imutável
 *   (app e banco); escritório lê, mas não configura;
 * - a equipe de saúde (examinador do trabalhador ou coordenador) registra check-ins; correção por
 *   substituição; o canal worker_portal é recusado no app, na REST e no banco;
 * - owner, colaborador, cliente e médico sem relação não leem check-ins (app, REST e SQL direto);
 * - agregados do escritório com grupo mínimo e supressão complementar (app e função do banco);
 * - outro tenant → 404; módulo Medicina desligado → invisível.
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
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { deleteEmployee } from "@/shared/db/repositories/employees";
import { WORKER_PORTAL_UNAVAILABLE } from "@/shared/domains/medicine/fatigue-program";
import {
  createCheckin,
  createDraft,
  deleteDraft,
  getAggregates,
  getCheckin,
  getCheckinContext,
  getProgram,
  listCheckins,
  listVersions,
  publishVersion,
  replaceDraft,
  saveProgram,
} from "@/shared/server/medicine/fatigue-program-core";
import {
  listFatigueCheckinsAction,
  saveFatigueProgramAction,
} from "@/shared/server/actions/medicine/fatigue-program";
import {
  GET as GET_PROGRAM,
  PUT as PUT_PROGRAM,
} from "@/app/api/v1/companies/[id]/fatigue-program/route";
import { POST as POST_VERSION } from "@/app/api/v1/companies/[id]/fatigue-program/versions/route";
import { DELETE as DELETE_VERSION } from "@/app/api/v1/companies/[id]/fatigue-program/versions/[versionId]/route";
import { POST as PUBLISH } from "@/app/api/v1/companies/[id]/fatigue-program/versions/[versionId]/publish/route";
import {
  GET as LIST_CHECKINS,
  POST as POST_CHECKIN,
} from "@/app/api/v1/companies/[id]/fatigue-program/checkins/route";
import { GET as SHOW_CHECKIN } from "@/app/api/v1/companies/[id]/fatigue-program/checkins/[checkinId]/route";
import { GET as AGGREGATES } from "@/app/api/v1/companies/[id]/fatigue-program/aggregates/route";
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
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000091";
const EXAMINER = "aaaaaaaa-0000-4000-8000-000000000092";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-000000000093";
const GES_A2 = "11111111-1111-1111-1111-1111111111f2";
// 6 trabalhadores no GES A (com o funcionário do seed) e 2 no GES A2.
const GES_A_WORKERS = [
  I.employeeA,
  ...[1, 2, 3, 4, 5].map((n) => `11111111-1111-1111-1111-11111111f0${n}0`),
];
const GES_A2_WORKERS = [6, 7].map((n) => `11111111-1111-1111-1111-11111111f0${n}0`);
const SECRET = "EXEMPLO-RELATO-INDIVIDUAL-SIGILOSO";

const req = (ctx: TenantContext, method = "GET", body?: unknown, query = "") =>
  new NextRequest(`http://localhost/api/v1/companies/fatigue-program${query}`, {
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
const versionParams = (id: string, versionId: string) => ({
  params: Promise.resolve({ id, versionId }),
});

const programInput = {
  objective: "Acompanhar sono e jornada (objetivo fictício definido pelo coordenador).",
  scope: "company",
  periodStart: "2026-01-01",
  minGroupSize: 5,
};
const questionsInput = {
  questions: [
    { kind: "scale_0_10", text: "Pergunta fictícia de escala" },
    { kind: "yes_no", text: "Pergunta fictícia de sim ou não" },
    { kind: "hours", text: "Pergunta fictícia de horas", sourceNote: "Fonte fictícia" },
    { kind: "free_text", text: "Pergunta fictícia aberta" },
  ],
};

(enabled ? describe : describe.skip)("Programa de fadiga (NOB-142)", () => {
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
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '91001', 'physician', 'active'),
      (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '91002', 'physician', 'active'),
      (${OTHER_DOCTOR}, 'org_a', 'Dra. Outra Fictícia', '91003', 'physician', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    await admin`insert into ges (id, org_id, company_id, work_unit_id, name)
      values (${GES_A2}, 'org_a', ${I.companyA}, ${I.workUnitA}, 'GES A2')`;
    for (const [index, id] of [...GES_A_WORKERS.slice(1), ...GES_A2_WORKERS].entries()) {
      const gesId = GES_A2_WORKERS.includes(id) ? GES_A2 : I.gesA;
      await admin`insert into employees (id, org_id, company_id, ges_id, job_role_id, full_name, cpf)
        values (${id}, 'org_a', ${I.companyA}, ${gesId}, ${I.jobRoleA}, ${`Trabalhador Fictício ${index + 1}`}, ${`5550000000${index}`})`;
    }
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

  const count = (actor: string, table: string, org = "org_a") =>
    asRuntime(
      actor,
      (tx) => tx.unsafe(`select count(*)::int as n from ${table}`),
      org,
    ).then((rows) => (rows as unknown as { n: number }[])[0].n);

  /** Programa configurado e questionário v1 publicado pelo coordenador. */
  async function setupProgram(overrides: Record<string, unknown> = {}) {
    const program = await saveProgram(coordinator, I.companyA, {
      ...programInput,
      ...overrides,
    });
    const draft = await createDraft(coordinator, I.companyA, questionsInput);
    const version = await publishVersion(coordinator, I.companyA, draft.id);
    return { program, version };
  }

  const answersFor = (
    version: { questions: { id: string; kind: string }[] },
    values: { scale: number; yes: boolean; hours: number; text?: string },
  ) =>
    version.questions.map((q) => ({
      questionId: q.id,
      value:
        q.kind === "scale_0_10"
          ? values.scale
          : q.kind === "yes_no"
            ? values.yes
            : q.kind === "hours"
              ? values.hours
              : (values.text ?? ""),
    }));

  it("coordenador configura, escreve e publica; publicada é imutável; escritório só lê", async () => {
    // Escritório e outros médicos não configuram.
    for (const ctx of [owner, staff, examiner, other])
      await expect(saveProgram(ctx, I.companyA, programInput)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    expect(await getProgram(staff, I.companyA)).toMatchObject({
      program: null,
      canConfigure: false,
    });
    expect((await getProgram(coordinator, I.companyA)).canConfigure).toBe(true);
    expect((await getProgram(examiner, I.companyA)).canConfigure).toBe(false);
    // Sem programa, não há questionário.
    await expect(
      createDraft(coordinator, I.companyA, questionsInput),
    ).rejects.toMatchObject({
      code: "VALIDATION",
    });

    const program = await saveProgram(coordinator, I.companyA, programInput);
    expect(program).toMatchObject({
      enabled: true,
      scope: "company",
      minGroupSize: 5,
      responsibleMedicoId: COORDINATOR,
      responsibleName: "Dra. Coordenadora Fictícia",
    });
    await expect(
      saveProgram(coordinator, I.companyA, { ...programInput, minGroupSize: 2 }),
    ).rejects.toMatchObject({ name: "ZodError" });
    // GES de outro tenant no público-alvo → recusado.
    await expect(
      saveProgram(coordinator, I.companyA, {
        ...programInput,
        scope: "ges",
        targetGesIds: [I.gesB],
      }),
    ).rejects.toMatchObject({ code: "FK_NOT_FOUND" });

    // Rascunho: só o coordenador; um por vez; editável e descartável.
    await expect(createDraft(staff, I.companyA, questionsInput)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const draft = await createDraft(coordinator, I.companyA, {
      questions: [{ kind: "hours", text: "Rascunho fictício" }],
    });
    expect(draft).toMatchObject({ version: 1, status: "draft" });
    await expect(
      createDraft(coordinator, I.companyA, questionsInput),
    ).rejects.toMatchObject({
      code: "VALIDATION",
    });
    const edited = await replaceDraft(coordinator, I.companyA, draft.id, questionsInput);
    expect(edited.questions.map((q) => [q.position, q.kind])).toEqual([
      [1, "scale_0_10"],
      [2, "yes_no"],
      [3, "hours"],
      [4, "free_text"],
    ]);
    await expect(publishVersion(staff, I.companyA, draft.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const published = await publishVersion(coordinator, I.companyA, draft.id);
    expect(published).toMatchObject({
      status: "published",
      publishedByName: "Dra. Coordenadora Fictícia",
    });

    // Publicada: imutável pelo app.
    for (const attempt of [
      () => replaceDraft(coordinator, I.companyA, draft.id, questionsInput),
      () => deleteDraft(coordinator, I.companyA, draft.id),
      () => publishVersion(coordinator, I.companyA, draft.id),
    ])
      await expect(attempt()).rejects.toMatchObject({ code: "VALIDATION" });
    // ...e pelo banco: a RLS não deixa mudar nem apagar; o gatilho barra pergunta nova e o owner
    // do banco (fora da RLS).
    await asRuntime(
      "coord",
      (tx) =>
        tx`update fatigue_questionnaire_versions set status = 'draft', published_at = null, published_by = null, published_by_medico_id = null`,
    );
    await asRuntime("coord", (tx) => tx`delete from fatigue_questions`);
    await asRuntime("coord", (tx) => tx`delete from fatigue_questionnaire_versions`);
    await expect(
      asRuntime(
        "coord",
        (tx) =>
          tx`insert into fatigue_questions (org_id, version_id, position, kind, text) values ('org_a', ${draft.id}, 9, 'yes_no', 'Forjada')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      admin`update fatigue_questionnaire_versions set version = 7 where id = ${draft.id}`,
    ).rejects.toMatchObject({ code: "23514" });
    const [stored] =
      await admin`select v.status, (select count(*)::int from fatigue_questions q where q.version_id = v.id) as n from fatigue_questionnaire_versions v where v.id = ${draft.id}`;
    expect(stored).toEqual({ status: "published", n: 4 });

    // Nova versão parte de rascunho novo (v2); o escritório lê programa e versões.
    const v2 = await createDraft(coordinator, I.companyA, questionsInput);
    expect(v2.version).toBe(2);
    expect(
      (await listVersions(staff, I.companyA)).map((v) => [v.version, v.status]),
    ).toEqual([
      [2, "draft"],
      [1, "published"],
    ]);
    expect((await getProgram(owner, I.companyA)).program?.objective).toBe(
      programInput.objective,
    );

    // Escrita forjada direto no banco por quem não é coordenador → recusada.
    await expect(
      asRuntime(
        "staff",
        (tx) =>
          tx`insert into fatigue_questionnaire_versions (org_id, company_id, program_id, version, created_by_medico_id, created_by) values ('org_a', ${I.companyA}, ${program.id}, 9, ${COORDINATOR}, 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await asRuntime(
      "staff",
      (tx) => tx`update fatigue_programs set min_group_size = 3, updated_by = 'staff'`,
    );
    expect(
      (await admin`select min_group_size from fatigue_programs`)[0].min_group_size,
    ).toBe(5);
    await expect(
      asRuntime("coord", (tx) => tx`delete from fatigue_programs`),
    ).rejects.toMatchObject({ code: "42501" });

    // REST e action com o mesmo gate.
    expect((await GET_PROGRAM(req(staff), params(I.companyA))).status).toBe(200);
    expect(
      (await PUT_PROGRAM(req(staff, "PUT", programInput), params(I.companyA))).status,
    ).toBe(403);
    expect(
      (await PUT_PROGRAM(req(client, "PUT", programInput), params(I.companyA))).status,
    ).toBe(403);
    expect(
      (await PUT_PROGRAM(req(coordinator, "PUT", programInput), params(I.companyA)))
        .status,
    ).toBe(200);
    expect(
      (await POST_VERSION(req(coordinator, "POST", questionsInput), params(I.companyA)))
        .status,
    ).toBe(422);
    expect(
      (await DELETE_VERSION(req(coordinator, "DELETE"), versionParams(I.companyA, v2.id)))
        .status,
    ).toBe(204);
    const v3 = await createDraft(coordinator, I.companyA, questionsInput);
    expect(
      (await PUBLISH(req(coordinator, "POST"), versionParams(I.companyA, v3.id))).status,
    ).toBe(200);
    expect(
      (await DELETE_VERSION(req(coordinator, "DELETE"), versionParams(I.companyA, v3.id)))
        .status,
    ).toBe(422);
    const denied = await saveFatigueProgramAction(I.companyA, programInput);
    expect(denied).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("equipe de saúde registra check-in; correção substitui; worker_portal recusado (app, REST e banco)", async () => {
    // Antes do programa: nada a registrar.
    await expect(
      createCheckin(coordinator, I.companyA, {
        employeeId: I.employeeA,
        checkinDate: "2026-03-10",
        answers: [],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const { version } = await setupProgram();
    await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    });

    // Contexto do formulário: o examinador atende só quem examinou; o coordenador, todos.
    const examinerContext = await getCheckinContext(examiner, I.companyA);
    expect(examinerContext.basis).toBe("examiner");
    expect(examinerContext.version?.id).toBe(version.id);
    expect(examinerContext.employees.map((e) => e.id)).toEqual([I.employeeA]);
    expect((await getCheckinContext(coordinator, I.companyA)).employees).toHaveLength(8);
    await expect(getCheckinContext(staff, I.companyA)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    const first = await createCheckin(examiner, I.companyA, {
      employeeId: I.employeeA,
      checkinDate: "2026-03-10",
      answers: answersFor(version, { scale: 7, yes: true, hours: 6.5, text: SECRET }),
    });
    expect(first).toMatchObject({
      channel: "health_team",
      version: 1,
      recordedByName: "Dr. Examinador Fictício",
      supersedesId: null,
    });
    expect(first.answers.map((a) => a.value)).toEqual([7, true, 6.5, SECRET]);
    const [row] = await admin`select ges_id from fatigue_checkins where id = ${first.id}`;
    expect(row.ges_id).toBe(I.gesA);

    // Examinador só atende quem examinou; o coordenador atende todos.
    await expect(
      createCheckin(examiner, I.companyA, {
        employeeId: GES_A_WORKERS[1],
        checkinDate: "2026-03-10",
        answers: answersFor(version, { scale: 1, yes: false, hours: 8 }),
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await createCheckin(coordinator, I.companyA, {
      employeeId: GES_A_WORKERS[1],
      checkinDate: "2026-03-11",
      answers: answersFor(version, { scale: 1, yes: false, hours: 8 }),
    });

    // Resposta faltando, fora do tipo e data fora do período.
    await expect(
      createCheckin(examiner, I.companyA, {
        employeeId: I.employeeA,
        checkinDate: "2026-03-12",
        answers: answersFor(version, { scale: 11, yes: true, hours: 6 }),
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "answers.1": expect.any(String) },
    });
    await expect(
      createCheckin(examiner, I.companyA, {
        employeeId: I.employeeA,
        checkinDate: "2025-12-31",
        answers: answersFor(version, { scale: 1, yes: true, hours: 6 }),
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { checkinDate: expect.any(String) },
    });

    // Correção: nova linha que substitui; a substituída não é corrigida duas vezes.
    const fixed = await createCheckin(examiner, I.companyA, {
      employeeId: I.employeeA,
      checkinDate: "2026-03-10",
      supersedesId: first.id,
      answers: answersFor(version, { scale: 6, yes: true, hours: 6.5 }),
    });
    expect(fixed.supersedesId).toBe(first.id);
    expect((await getCheckin(examiner, I.companyA, first.id)).supersededById).toBe(
      fixed.id,
    );
    await expect(
      createCheckin(examiner, I.companyA, {
        employeeId: I.employeeA,
        checkinDate: "2026-03-10",
        supersedesId: first.id,
        answers: answersFor(version, { scale: 5, yes: true, hours: 6.5 }),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const listed = await listCheckins(examiner, I.companyA);
    expect(listed.basis).toBe("examiner");
    expect(listed.checkins.map((c) => c.id).sort()).toEqual([first.id, fixed.id].sort());
    expect((await listCheckins(coordinator, I.companyA)).checkins).toHaveLength(3);

    // Portal do trabalhador: recusado no app e na REST com a mensagem clara.
    await expect(
      createCheckin(coordinator, I.companyA, {
        employeeId: I.employeeA,
        checkinDate: "2026-03-13",
        channel: "worker_portal",
        answers: answersFor(version, { scale: 1, yes: true, hours: 6 }),
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: WORKER_PORTAL_UNAVAILABLE,
      fields: { channel: WORKER_PORTAL_UNAVAILABLE },
    });
    const rest = await POST_CHECKIN(
      req(coordinator, "POST", {
        employeeId: I.employeeA,
        checkinDate: "2026-03-13",
        channel: "worker_portal",
        answers: answersFor(version, { scale: 1, yes: true, hours: 6 }),
      }),
      params(I.companyA),
    );
    expect(rest.status).toBe(422);
    expect((await rest.json()).error.message).toBe(WORKER_PORTAL_UNAVAILABLE);
    // ...e no banco, pela conta clínica e pelo owner do banco (fora da RLS).
    const forgePortal = (sqlClient: postgres.Sql | postgres.TransactionSql) =>
      sqlClient`insert into fatigue_checkins (org_id, company_id, program_id, version_id, employee_id, checkin_date, channel, recorded_by_medico_id, recorded_by)
        select 'org_a', ${I.companyA}, v.program_id, v.id, ${I.employeeA}, '2026-03-13', 'worker_portal', ${COORDINATOR}, 'coord'
        from fatigue_questionnaire_versions v where v.id = ${version.id}`;
    await expect(asRuntime("coord", (tx) => forgePortal(tx))).rejects.toMatchObject({
      code: "23514",
      message: WORKER_PORTAL_UNAVAILABLE,
    });
    await expect(forgePortal(admin)).rejects.toMatchObject({ code: "23514" });
    await admin`alter table fatigue_checkins disable trigger fatigue_checkins_guard`;
    try {
      await expect(forgePortal(admin)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "ck_fatigue_checkins_worker_portal_disabled",
      });
    } finally {
      await admin`alter table fatigue_checkins enable trigger fatigue_checkins_guard`;
    }

    // Programa desligado: sem novos check-ins.
    await saveProgram(coordinator, I.companyA, { ...programInput, enabled: false });
    await expect(
      createCheckin(coordinator, I.companyA, {
        employeeId: I.employeeA,
        checkinDate: "2026-03-14",
        answers: answersFor(version, { scale: 1, yes: true, hours: 6 }),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Guarda: trabalhador com check-in não é excluído.
    await expect(deleteEmployee("org_a", I.employeeA)).rejects.toMatchObject({
      code: "IN_USE",
    });
  });

  it("owner, colaborador, cliente e médico sem relação não leem check-ins (app, REST e SQL direto)", async () => {
    const { version } = await setupProgram();
    const checkin = await createCheckin(coordinator, I.companyA, {
      employeeId: I.employeeA,
      checkinDate: "2026-04-01",
      answers: answersFor(version, { scale: 3, yes: false, hours: 7, text: SECRET }),
    });

    for (const ctx of [owner, staff, other, client]) {
      await expect(listCheckins(ctx, I.companyA)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(getCheckin(ctx, I.companyA, checkin.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        createCheckin(ctx, I.companyA, {
          employeeId: I.employeeA,
          checkinDate: "2026-04-02",
          answers: answersFor(version, { scale: 3, yes: false, hours: 7 }),
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    for (const ctx of [owner, staff, other, client]) {
      const res = await LIST_CHECKINS(req(ctx), params(I.companyA));
      expect(res.status).toBe(403);
      expect(await res.text()).not.toContain(SECRET);
      expect(
        (
          await SHOW_CHECKIN(req(ctx), {
            params: Promise.resolve({ id: I.companyA, checkinId: checkin.id }),
          })
        ).status,
      ).toBe(403);
    }
    expect((await LIST_CHECKINS(req(coordinator), params(I.companyA))).status).toBe(200);
    const action = await listFatigueCheckinsAction(I.companyA);
    expect(action).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });

    for (const table of ["fatigue_checkins", "fatigue_checkin_answers"]) {
      expect(await count("coord", table)).toBeGreaterThan(0);
      for (const actor of ["owner", "staff", "client", "other-doc", "examiner", ""])
        expect(await count(actor, table)).toBe(0);
      expect(await count("owner-b", table, "org_b")).toBe(0);
    }
    // Inclusão forjada como owner ou em nome de outro médico → recusada; sem UPDATE/DELETE.
    for (const [actor, medico] of [
      ["owner", COORDINATOR],
      ["staff", COORDINATOR],
      ["other-doc", OTHER_DOCTOR],
      ["examiner", COORDINATOR],
    ] as const)
      await expect(
        asRuntime(
          actor,
          (tx) =>
            tx`insert into fatigue_checkins (org_id, company_id, program_id, version_id, employee_id, checkin_date, recorded_by_medico_id, recorded_by)
              select 'org_a', ${I.companyA}, v.program_id, v.id, ${I.employeeA}, '2026-04-03', ${medico}, ${actor}
              from fatigue_questionnaire_versions v where v.id = ${version.id}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime(
        "coord",
        (tx) => tx`update fatigue_checkins set checkin_date = '2026-04-02'`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime("coord", (tx) => tx`delete from fatigue_checkin_answers`),
    ).rejects.toMatchObject({ code: "42501" });
    // Resposta fora da transação do check-in → recusada (só nasce com o check-in).
    const [question] = version.questions;
    await expect(
      asRuntime(
        "coord",
        (tx) =>
          tx`insert into fatigue_checkin_answers (org_id, checkin_id, question_id, value_number) values ('org_a', ${checkin.id}, ${question.id}, 1)`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("agregados: grupo mínimo, supressão complementar, sem texto livre nem dado individual", async () => {
    const { version } = await setupProgram();
    // 6 no GES A (escala 1..6, horas 5..10, sim nos 4 primeiros) e 2 no GES A2.
    const checkins: string[] = [];
    for (const [index, employeeId] of GES_A_WORKERS.entries()) {
      const row = await createCheckin(coordinator, I.companyA, {
        employeeId,
        checkinDate: "2026-05-04",
        answers: answersFor(version, {
          scale: index + 1,
          yes: index < 4,
          hours: index + 5,
          text: SECRET,
        }),
      });
      checkins.push(row.id);
    }
    for (const employeeId of GES_A2_WORKERS)
      await createCheckin(coordinator, I.companyA, {
        employeeId,
        checkinDate: "2026-05-04",
        answers: answersFor(version, { scale: 10, yes: false, hours: 12 }),
      });

    const aggregates = await getAggregates(staff, I.companyA);
    expect(aggregates.minGroupSize).toBe(5);
    expect(aggregates.freeTextQuestions).toBe(1);
    expect(aggregates.questions.map((q) => q.kind)).toEqual([
      "scale_0_10",
      "yes_no",
      "hours",
    ]);
    const [scale, yesNo, hours] = aggregates.questions;
    // Empresa (8 trabalhadores): visível. GES A2 (2): insuficiente → GES A oculto (subtração).
    expect(scale.company).toMatchObject({
      status: "ok",
      workers: 8,
      n: 8,
      stats: { mean: 5.13, median: 4.5 },
    });
    expect(yesNo.company?.stats).toEqual({ kind: "yes_no", yes: 4, no: 4 });
    expect(hours.company?.stats).toMatchObject({ mean: 8.63, median: 8.5 });
    for (const q of aggregates.questions)
      expect(q.breakdown.map((c) => [c.label, c.status, c.stats])).toEqual([
        ["GES A", "withheld", null],
        ["GES A2", "insufficient", null],
      ]);
    const body = JSON.stringify(aggregates);
    expect(body).not.toContain(SECRET);
    for (const id of [...GES_A_WORKERS, ...GES_A2_WORKERS])
      expect(body).not.toContain(id);

    // A função do banco (chamada direta pelo escritório) já devolve as células suprimidas.
    const cells = (await asRuntime(
      "staff",
      (tx) =>
        tx`select * from fatigue_program_aggregate_cells(${aggregates.program!.id}::uuid, ${version.id}::uuid)`,
    )) as unknown as { cell_group: string; cell_status: string; cell_values: unknown }[];
    expect(cells).toHaveLength(9);
    for (const c of cells.filter((c) => c.cell_group !== "company")) {
      expect(c.cell_status).not.toBe("ok");
      expect(c.cell_values).toBeNull();
    }
    // Outro tenant não lê pela função.
    expect(
      await asRuntime(
        "owner-b",
        (tx) =>
          tx`select * from fatigue_program_aggregate_cells(${aggregates.program!.id}::uuid, ${version.id}::uuid)`,
        "org_b",
      ),
    ).toHaveLength(0);

    // Correção substitui: o check-in substituído sai dos agregados.
    await createCheckin(coordinator, I.companyA, {
      employeeId: GES_A_WORKERS[0],
      checkinDate: "2026-05-04",
      supersedesId: checkins[0],
      answers: answersFor(version, { scale: 9, yes: true, hours: 5 }),
    });
    const corrected = await getAggregates(staff, I.companyA);
    expect(corrected.questions[0].company).toMatchObject({
      n: 8,
      stats: { mean: 6.13 },
    });

    // Com o GES A2 vazio, o detalhamento do GES A aparece.
    await admin`update employees set ges_id = ${I.gesA} where ges_id = ${GES_A2}`;
    await admin`update fatigue_checkins set ges_id = ${I.gesA} where ges_id = ${GES_A2}`;
    const merged = await getAggregates(staff, I.companyA);
    expect(merged.questions[0].breakdown).toEqual([
      expect.objectContaining({ label: "GES A", status: "ok", workers: 8 }),
    ]);

    // Grupo mínimo maior que a empresa: tudo insuficiente.
    await saveProgram(coordinator, I.companyA, { ...programInput, minGroupSize: 10 });
    const strict = await getAggregates(staff, I.companyA);
    for (const q of strict.questions) {
      expect(q.company).toMatchObject({ status: "insufficient", n: null, stats: null });
      expect(q.breakdown.every((c) => c.status === "insufficient")).toBe(true);
    }

    const res = await AGGREGATES(req(owner), params(I.companyA));
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain(SECRET);
    expect((await AGGREGATES(req(client), params(I.companyA))).status).toBe(403);
  });

  it("outro tenant → 404; Medicina desligada → invisível", async () => {
    const { program, version } = await setupProgram();
    await createCheckin(coordinator, I.companyA, {
      employeeId: I.employeeA,
      checkinDate: "2026-06-01",
      answers: answersFor(version, { scale: 2, yes: true, hours: 7 }),
    });

    for (const run of [
      () => getProgram(ownerB, I.companyA),
      () => listVersions(ownerB, I.companyA),
      () => getAggregates(ownerB, I.companyA),
      () => listCheckins(ownerB, I.companyA),
      () => saveProgram(ownerB, I.companyA, programInput),
    ])
      await expect(run()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await GET_PROGRAM(req(ownerB), params(I.companyA))).status).toBe(404);
    expect((await AGGREGATES(req(ownerB), params(I.companyA))).status).toBe(404);
    expect((await LIST_CHECKINS(req(ownerB), params(I.companyA))).status).toBe(404);
    // Versão de outra empresa/tenant → 404.
    await expect(
      getAggregates(staff, I.companyA, "aaaaaaaa-0000-4000-8000-0000000000ff"),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const table of ["fatigue_programs", "fatigue_questionnaire_versions"])
      expect(await count("owner-b", table, "org_b")).toBe(0);

    await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
    for (const run of [
      () => getProgram(staff, I.companyA),
      () => getAggregates(staff, I.companyA),
      () => listCheckins(coordinator, I.companyA),
      () => saveProgram(coordinator, I.companyA, programInput),
    ])
      await expect(run()).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const table of [
      "fatigue_programs",
      "fatigue_questionnaire_versions",
      "fatigue_questions",
      "fatigue_checkins",
      "fatigue_checkin_answers",
    ])
      expect(await count("coord", table)).toBe(0);
    expect(
      await asRuntime(
        "staff",
        (tx) =>
          tx`select * from fatigue_program_aggregate_cells(${program.id}::uuid, ${version.id}::uuid)`,
      ),
    ).toHaveLength(0);
  });
});
