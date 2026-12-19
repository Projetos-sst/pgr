/**
 * F6b (NOB-110, lacuna 10): indicação de CAT pelo médico (NR-7 7.5.19.5 a–c, 7.5.19.6) contra
 * Postgres efêmero. Clínico do exame cria; outro médico não (app e banco); sem exame, só o
 * coordenador; CID e CPF recusados; equipe registra a CAT ligando o acidente (mesma empresa e
 * trabalhador) ou "não emitida"; autor cancela; um desfecho; só inclusão; guarda do trabalhador;
 * cliente 403; outro tenant 404; pendência; nenhuma chamada externa. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { deleteAccident } from "@/shared/db/repositories/accidents";
import { deleteEmployee } from "@/shared/db/repositories/employees";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import {
  getPendingItemGroups as getPendingItems,
  readPending,
} from "@/shared/db/repositories/pending-items";
import type { PendingProviderKey } from "@/shared/domains/platform/pending-providers";

/** M4: o provedor da página de Pendências conta o MESMO que o grupo legado (paridade). */
const providerCounts = (key: PendingProviderKey) =>
  readPending("org_a", "", (r) => r.counts(key));
import {
  createCatNotice,
  getCatNotice,
  listCompanyCatNotices,
  listEmployeeCatNotices,
  recordCatNoticeEvent,
} from "@/shared/server/medicine/cat-notice-core";
import {
  GET as LIST,
  POST as CREATE,
} from "@/app/api/v1/employees/[id]/cat-notices/route";
import { GET as GET_ONE } from "@/app/api/v1/cat-notices/[id]/route";
import { POST as EVENT } from "@/app/api/v1/cat-notices/[id]/events/route";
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
const examiner: TenantContext = { ...owner, userId: "exam-doc", role: "collaborator" };
const other: TenantContext = { ...owner, userId: "other-doc", role: "collaborator" };
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000a1";
const EXAMINER = "aaaaaaaa-0000-4000-8000-0000000000a2";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-0000000000a3";
const ACCIDENT_A = "aaaaaaaa-0000-4000-8000-0000000000b1";
const ACCIDENT_A2 = "aaaaaaaa-0000-4000-8000-0000000000b2";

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

(enabled ? describe : describe.skip)("F6b — indicação de CAT (NOB-110)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  let examId: string;
  const originalEnv = { ...process.env };
  const today = todayInSaoPaulo();
  const body = (extra: Record<string, unknown> = {}) => ({
    healthExamId: examId,
    nature: "occupational_disease",
    eventOn: today,
    leaveRecommended: true,
    socialSecurityReferralRecommended: true,
    note: "Avaliar os demais trabalhadores do mesmo setor (7.5.19.6).",
    ...extra,
  });

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
    runtime = (await import("postgres")).default(
      process.env.INTEGRATION_APP_RUNTIME_URL!,
      {
        max: 1,
        prepare: false,
      },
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('coord','c@example.test'),('exam-doc','e@example.test'),('other-doc','x@example.test'),('client','cl@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','coord','collaborator'),('org_a','exam-doc','collaborator'),('org_a','other-doc','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '92001', 'physician', 'active'),
      (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '92002', 'physician', 'active'),
      (${OTHER_DOCTOR}, 'org_a', 'Dr. Outro Fictício', '92003', 'physician', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    for (const [medico, user] of [
      [COORDINATOR, "coord"],
      [EXAMINER, "exam-doc"],
      [OTHER_DOCTOR, "other-doc"],
    ])
      await linkByInvitation(owner, medico, {
        userId: user,
        reason: "Vínculo fictício.",
      });
    const exam = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: today,
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as never);
    examId = exam.id;
    await admin.unsafe(`
      insert into accidents (id, org_id, number, company_id, employee_id, occurred_at, type, category, severity) values
        ('${ACCIDENT_A}','org_a', 901, '${I.companyA}', '${I.employeeA}', now(), 'occupational_disease', 'with_leave', 'minor'),
        ('${ACCIDENT_A2}','org_a', 902, '${M.companyA2}', '${M.employeeA2}', now(), 'typical', 'without_leave', 'minor');
    `);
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

  it("examinador do exame cria; outro médico e a equipe não (app e banco)", async () => {
    const fetchSpy = jest.spyOn(global, "fetch");
    const created = await createCatNotice(examiner, I.employeeA, body());
    expect(created).toMatchObject({
      status: "pending_employer",
      companyId: I.companyA,
      authorName: "Dr. Examinador Fictício",
      leaveRecommended: true,
      // O desfecho é da organização: o médico autor só cancela.
      availableEvents: ["cancelled"],
    });
    // Nenhuma chamada externa (INSS, eSocial, e-mail).
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    // O coordenador em vigor também cria pelo exame da empresa.
    expect((await createCatNotice(coordinator, I.employeeA, body())).status).toBe(
      "pending_employer",
    );
    for (const ctx of [other, staff, owner])
      await expect(createCatNotice(ctx, I.employeeA, body())).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    await expect(
      asRuntime(
        "other-doc",
        (tx) => tx`insert into medical_cat_notices
          (org_id, company_id, employee_id, health_exam_id, nature, event_on, leave_recommended,
           social_security_referral_recommended, authored_by_medico_id, created_by)
          values ('org_a', ${I.companyA}, ${I.employeeA}, ${examId}, 'work_accident', ${today},
            false, false, ${OTHER_DOCTOR}, 'other-doc')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Sem exame: só o coordenador em vigor da empresa atual do trabalhador.
    await expect(
      createCatNotice(examiner, I.employeeA, body({ healthExamId: undefined })),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const noExam = await createCatNotice(
      coordinator,
      I.employeeA,
      body({ healthExamId: undefined, nature: "work_accident" }),
    );
    expect(noExam.healthExamId).toBeNull();
  });

  it("sem CID, sem CPF, sem data futura (app e banco)", async () => {
    await expect(
      createCatNotice(examiner, I.employeeA, body({ note: "Compatível com M54.5." })),
    ).rejects.toMatchObject({ issues: expect.any(Array) });
    await expect(
      createCatNotice(examiner, I.employeeA, body({ eventOn: "2099-01-01" })),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      asRuntime(
        "exam-doc",
        (tx) => tx`insert into medical_cat_notices
          (org_id, company_id, employee_id, health_exam_id, nature, event_on, leave_recommended,
           social_security_referral_recommended, note, authored_by_medico_id, created_by)
          values ('org_a', ${I.companyA}, ${I.employeeA}, ${examId}, 'work_accident', ${today},
            false, false, 'Suspeita de J45 no trabalhador.', ${EXAMINER}, 'exam-doc')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    const res = await CREATE(
      req(examiner, "POST", body({ note: "CPF 123.456.789-09" })),
      params(I.employeeA),
    );
    expect(res.status).toBe(422);
    // O contrato não tem CID nem diagnóstico.
    const created = await createCatNotice(examiner, I.employeeA, body());
    const json = JSON.stringify(await getCatNotice(staff, created.id));
    expect(json).not.toMatch(/cid|diagnos/i);
  });

  it("equipe registra a CAT com o acidente; acidente de outra empresa recusado; um desfecho", async () => {
    const created = await createCatNotice(examiner, I.employeeA, body());
    await expect(
      recordCatNoticeEvent(staff, created.id, {
        kind: "cat_registered",
        accidentId: ACCIDENT_A2,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // O banco recusa o acidente de outra empresa (23514), mesmo fora do app.
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`insert into medical_cat_notice_events
          (org_id, company_id, notice_id, kind, accident_id, actor_user_id)
          values ('org_a', ${I.companyA}, ${created.id}, 'cat_registered', ${ACCIDENT_A2}, 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // O médico autor não registra a CAT pela organização (app e banco).
    await expect(
      recordCatNoticeEvent(examiner, created.id, {
        kind: "cat_registered",
        accidentId: ACCIDENT_A,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      asRuntime(
        "exam-doc",
        (tx) => tx`insert into medical_cat_notice_events
          (org_id, company_id, notice_id, kind, accident_id, actor_user_id)
          values ('org_a', ${I.companyA}, ${created.id}, 'cat_registered', ${ACCIDENT_A}, 'exam-doc')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    const registered = await recordCatNoticeEvent(staff, created.id, {
      kind: "cat_registered",
      accidentId: ACCIDENT_A,
    });
    expect(registered).toMatchObject({
      status: "cat_registered",
      event: { accidentId: ACCIDENT_A },
      availableEvents: [],
    });
    await expect(
      recordCatNoticeEvent(staff, created.id, {
        kind: "not_issued",
        note: "Organização decidiu não emitir.",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`insert into medical_cat_notice_events
          (org_id, company_id, notice_id, kind, note, actor_user_id)
          values ('org_a', ${I.companyA}, ${created.id}, 'not_issued', 'Segundo desfecho fictício.', 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "23505" });
    // Acidente ligado não sai.
    await expect(deleteAccident("org_a", ACCIDENT_A)).rejects.toMatchObject({
      code: "IN_USE",
    });
  });

  it("não emitida exige motivo; autor cancela; outra conta não cancela", async () => {
    const a = await createCatNotice(examiner, I.employeeA, body());
    const ev = await EVENT(
      req(staff, "POST", {
        kind: "not_issued",
        note: "Organização avaliou e não emitiu.",
      }),
      params(a.id),
    );
    expect(ev.status).toBe(201);
    expect(await ev.json()).toMatchObject({ status: "not_issued" });
    const b = await createCatNotice(examiner, I.employeeA, body());
    await expect(
      recordCatNoticeEvent(staff, b.id, { kind: "cancelled" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`insert into medical_cat_notice_events
          (org_id, company_id, notice_id, kind, actor_user_id)
          values ('org_a', ${I.companyA}, ${b.id}, 'cancelled', 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    expect(
      (await recordCatNoticeEvent(examiner, b.id, { kind: "cancelled" })).status,
    ).toBe("cancelled");
  });

  it("só inclusão; guarda do trabalhador; cliente 403; outro tenant 404; pendência; módulo", async () => {
    const created = await createCatNotice(examiner, I.employeeA, body());
    for (const stmt of [
      (tx: postgres.TransactionSql) =>
        tx`update medical_cat_notices set leave_recommended = false where id = ${created.id}`,
      (tx: postgres.TransactionSql) =>
        tx`delete from medical_cat_notices where id = ${created.id}`,
    ])
      await expect(asRuntime("owner", stmt)).rejects.toMatchObject({ code: "42501" });
    await expect(deleteEmployee("org_a", I.employeeA)).rejects.toMatchObject({
      code: "IN_USE",
    });
    expect((await LIST(req(client), params(I.employeeA))).status).toBe(403);
    expect((await CREATE(req(client, "POST", body()), params(I.employeeA))).status).toBe(
      403,
    );
    expect((await GET_ONE(req(ownerB), params(created.id))).status).toBe(404);
    expect((await LIST(req(ownerB), params(I.employeeA))).status).toBe(404);
    const [{ n }] = await asRuntime(
      "owner-b",
      (tx) => tx`select count(*)::int as n from medical_cat_notices`,
      "org_b",
    );
    expect(n).toBe(0);
    expect(await listEmployeeCatNotices(staff, I.employeeA)).toHaveLength(1);
    expect(await listCompanyCatNotices(staff, I.companyA)).toHaveLength(1);
    const pending = await getPendingItems("org_a");
    expect(pending.catNoticesPendingTotal).toBe(1);
    expect(await providerCounts("cat_notices_pending")).toMatchObject({
      ok: true,
      value: { count: 1, overdue: 0, focus: I.employeeA },
    });
    expect(pending.catNoticesPending[0]).toMatchObject({
      primary: "Func A",
      href: `/employees/${I.employeeA}`,
    });
    // Empresa sem Medicina: a indicação some da leitura (módulo) e a lista é recusada.
    await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
    await expect(listCompanyCatNotices(staff, I.companyA)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect((await getPendingItems("org_a")).catNoticesPendingTotal).toBe(0);
    expect(await providerCounts("cat_notices_pending")).toEqual({
      ok: true,
      value: { count: 0, overdue: 0 },
    });
  });

  // Revisão independente (P2): a nota livre da indicação é só dos clínicos.
  it("nota da indicação só para clínicos (autor, examinador, coordenador); equipe não recebe", async () => {
    const created = await createCatNotice(examiner, I.employeeA, body());
    const note = "Avaliar os demais trabalhadores do mesmo setor (7.5.19.6).";
    for (const ctx of [examiner, coordinator])
      expect((await getCatNotice(ctx, created.id)).note).toBe(note);
    expect((await getCatNotice(staff, created.id)).note).toBeNull();
    expect((await listEmployeeCatNotices(staff, I.employeeA))[0].note).toBeNull();
    expect((await listCompanyCatNotices(owner, I.companyA))[0].note).toBeNull();
    const res = await GET_ONE(req(staff), params(created.id));
    expect((await res.json()).note).toBeNull();
    const list = await LIST(req(other), params(I.employeeA));
    expect((await list.json())[0].note).toBeNull();
    // A equipe ainda vê a indicação, a data e o desfecho.
    expect(await getCatNotice(staff, created.id)).toMatchObject({
      eventOn: today,
      status: "pending_employer",
    });
  });

  // Revisão independente (P2): trabalhador que muda para empresa sem Medicina.
  it("trabalhador transferido para empresa sem Medicina: a indicação segue listada e o desfecho alcançável", async () => {
    const created = await createCatNotice(examiner, I.employeeA, body());
    await admin`update employees set company_id = ${M.companyA3} where id = ${I.employeeA}`;
    const items = await listEmployeeCatNotices(staff, I.employeeA);
    expect(items.map((n) => n.id)).toEqual([created.id]);
    expect(
      (
        await recordCatNoticeEvent(staff, created.id, {
          kind: "not_issued",
          note: "Organização avaliou e não emitiu.",
        })
      ).status,
    ).toBe("not_issued");
  });
});
