/**
 * F6a (NOB-110): pendências de exame do trabalhador contra Postgres efêmero.
 * - Lacuna 5 (NR-7 7.5.10): histórico de lotação escrito pelo gatilho com a data da mudança,
 *   comparação de riscos do sistema, situação derivada, simulação, avaliação do coordenador,
 *   só inclusão, isolamento, módulo (só PGR, só Medicina, ambos), cliente fora e efeito nas
 *   pendências (cronograma sob demanda e /pending-items).
 * - Lacuna 6 (NR-7 7.5.9): vínculo "cumprido com atraso" com motivo e a guarda do banco.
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
import { annulHealthExam, createHealthExam } from "@/shared/db/repositories/health-exams";
import { deleteEmployee } from "@/shared/db/repositories/employees";
import { deleteCompany } from "@/shared/db/repositories/companies";
import { deleteGes } from "@/shared/db/repositories/ges";
import { deleteJobRole } from "@/shared/db/repositories/job-roles";
import { loadPendingSources } from "@/shared/db/repositories/pcmso-action-schedule-facts";
import {
  getPendingItemGroups as getPendingItems,
  readPending,
} from "@/shared/db/repositories/pending-items";
import type { PendingProviderKey } from "@/shared/domains/platform/pending-providers";

/** M4: o provedor da página de Pendências conta o MESMO que o grupo legado (paridade). */
const providerCounts = (key: PendingProviderKey) =>
  readPending("org_a", "", (r) => r.counts(key));
import { updateEmployeeAction } from "@/shared/server/actions/pgr/employees";
import {
  listAssignmentChanges,
  previewAssignmentRiskChange,
  recordRiskChangeAssessment,
} from "@/shared/server/medicine/assignment-change-core";
import {
  confirmReturn,
  createAbsence,
  linkReturnExam,
} from "@/shared/server/medicine/absence-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import { GET as HISTORY } from "@/app/api/v1/employees/[id]/assignment-changes/route";
import { POST as PREVIEW } from "@/app/api/v1/employees/[id]/assignment-change-preview/route";
import { POST as ASSESS } from "@/app/api/v1/assignment-changes/[id]/assessments/route";
import { PUT as UPDATE_EMPLOYEE } from "@/app/api/v1/employees/[id]/route";
import { adminClient, applyMigrations } from "../_helpers/db";
import {
  MEDICINE_IDS as M,
  saoPauloDatePlus,
  seedMedicine,
} from "../_helpers/medicine-seed";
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
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000081";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-000000000082";
const GES_A2 = "aaaaaaaa-0000-4000-8000-0000000000a2";
const GES_A_SAME = "aaaaaaaa-0000-4000-8000-0000000000a5";
const RISK_A2 = "aaaaaaaa-0000-4000-8000-0000000000a3";
const RISK_A_SAME = "aaaaaaaa-0000-4000-8000-0000000000a6";
const WU_A2 = "aaaaaaaa-0000-4000-8000-0000000000b2";
const WU_A3 = "aaaaaaaa-0000-4000-8000-0000000000b3";
const GES_ON_A2 = "aaaaaaaa-0000-4000-8000-0000000000c2";
const GES_ON_A3 = "aaaaaaaa-0000-4000-8000-0000000000c3";
const COMPANY_P = "aaaaaaaa-0000-4000-8000-0000000000d1";
const COMPANY_M = "aaaaaaaa-0000-4000-8000-0000000000d2";
const WU_P = "aaaaaaaa-0000-4000-8000-0000000000d3";
const WU_M = "aaaaaaaa-0000-4000-8000-0000000000d4";
const GES_P1 = "aaaaaaaa-0000-4000-8000-0000000000d5";
const GES_P2 = "aaaaaaaa-0000-4000-8000-0000000000d6";
const GES_M1 = "aaaaaaaa-0000-4000-8000-0000000000d7";
const GES_M2 = "aaaaaaaa-0000-4000-8000-0000000000d8";
const ROLE_M = "aaaaaaaa-0000-4000-8000-0000000000d9";
const EMP_P = "aaaaaaaa-0000-4000-8000-0000000000e1";
const EMP_P2 = "aaaaaaaa-0000-4000-8000-0000000000e2";
const EMP_M = "aaaaaaaa-0000-4000-8000-0000000000e3";
const JUSTIFICATION = "Avaliação fictícia: mesma exposição na prática, sem exame.";

const req = (ctx: TenantContext, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/x", {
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

(enabled ? describe : describe.skip)("F6a — pendências de exame (NOB-110)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
  const today = todayInSaoPaulo();
  const daysAgo = (n: number) => saoPauloDatePlus(-n, today);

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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('coord','c@example.test'),('other-doc','x@example.test'),('client','cl@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','coord','collaborator'),('org_a','other-doc','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '81001', 'physician', 'active'),
      (${OTHER_DOCTOR}, 'org_a', 'Dr. Outro Fictício', '81002', 'physician', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    // GES A2 (riscos diferentes) e GES "igual" (mesmo risco do GES A) na empresa A, no PGR A.
    await admin.unsafe(`
      insert into ges (id, org_id, company_id, work_unit_id, name) values
        ('${GES_A2}','org_a','${I.companyA}','${I.workUnitA}','GES A2 Fictício'),
        ('${GES_A_SAME}','org_a','${I.companyA}','${I.workUnitA}','GES A Igual Fictício');
      insert into risks (id, org_id, ges_id, agent_type, description) values
        ('${RISK_A2}','org_a','${GES_A2}','physical','Calor fictício'),
        ('${RISK_A_SAME}','org_a','${GES_A_SAME}','physical','Ruído contínuo');
      insert into pgr_ges (org_id, pgr_id, ges_id) values
        ('org_a','${I.pgrA}','${GES_A2}'), ('org_a','${I.pgrA}','${GES_A_SAME}');
      insert into work_units (id, org_id, company_id, name, description) values
        ('${WU_A2}','org_a','${M.companyA2}','WU A2','desc'),
        ('${WU_A3}','org_a','${M.companyA3}','WU A3','desc');
      insert into ges (id, org_id, company_id, work_unit_id, name) values
        ('${GES_ON_A2}','org_a','${M.companyA2}','${WU_A2}','GES só Medicina'),
        ('${GES_ON_A3}','org_a','${M.companyA3}','${WU_A3}','GES só PGR');
    `);
    const source = await registerMedicalRiskSource(owner, I.companyA, {
      kind: "internal",
      pgrId: I.pgrA,
    });
    await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
    await linkByInvitation(owner, COORDINATOR, {
      userId: "coord",
      reason: "Coordenadora fictícia.",
    });
    await linkByInvitation(owner, OTHER_DOCTOR, {
      userId: "other-doc",
      reason: "Médico sem designação.",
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

  const employeeA = {
    companyId: I.companyA,
    fullName: "Func A",
    cpf: "12345678901",
  };
  const move = (
    gesId: string | null,
    extra: Record<string, unknown> = {},
    base: Record<string, unknown> = employeeA,
    id: string = I.employeeA,
  ) =>
    updateEmployeeAction(id, {
      ...base,
      gesId: gesId ?? "",
      jobRoleId: "",
      ...extra,
    } as never);

  it("troca de GES com riscos diferentes: histórico com a data, comparação, pendência e cumprimento", async () => {
    const effectiveOn = daysAgo(5);
    const result = await move(GES_A2, { assignmentEffectiveOn: effectiveOn });
    expect(result.ok).toBe(true);
    let [change] = await listAssignmentChanges(staff, I.employeeA);
    expect(change).toMatchObject({
      previousGesId: I.gesA,
      newGesId: GES_A2,
      previousJobRoleId: I.jobRoleA,
      newJobRoleId: null,
      effectiveOn,
      assessments: [
        expect.objectContaining({ kind: "system_comparison", outcome: "changed" }),
      ],
      riskChange: expect.objectContaining({ status: "overdue", deadline: effectiveOn }),
    });
    // Sem justificativa nem dado clínico no payload.
    expect(JSON.stringify(change)).not.toMatch(/justification|aptitude|notes/);
    // Pendência no cronograma sob demanda e no painel de pendências.
    const year = today.slice(0, 4);
    const pending = await loadPendingSources(
      staff,
      I.companyA,
      { start: `${year}-01-01`, end: `${year}-12-31` },
      today,
    );
    expect(pending.onDemand).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "change_of_function", employeeId: I.employeeA }),
      ]),
    );
    const items = await getPendingItems("org_a");
    expect(items.riskChangeExamsPendingTotal).toBe(1);
    expect(await providerCounts("risk_change_exams_pending")).toMatchObject({
      ok: true,
      value: { count: 1, overdue: items.riskChangeExamsOverdueTotal, focus: I.employeeA },
    });
    expect(items.riskChangeExamsPending[0]).toMatchObject({
      primary: "Func A",
      href: `/employees/${I.employeeA}`,
    });
    // Exame de mudança de riscos até a data → cumprido; anulado não cumpre.
    const exam = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "change_of_function",
      performedAt: daysAgo(6),
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as never);
    [change] = await listAssignmentChanges(staff, I.employeeA);
    expect(change.riskChange).toMatchObject({ status: "done", examId: exam.id });
    await annulHealthExam(owner, exam.id, "Exame registrado por engano no teste.");
    [change] = await listAssignmentChanges(staff, I.employeeA);
    expect(change.riskChange?.status).toBe("overdue");
    // Sem data: hoje.
    await move(I.gesA);
    const changes = await listAssignmentChanges(staff, I.employeeA);
    expect(changes[0]).toMatchObject({ effectiveOn: today, newGesId: I.gesA });
    // Funcionário com histórico de lotação não é excluído (guarda: IN_USE).
    await expect(deleteEmployee("org_a", I.employeeA)).rejects.toMatchObject({
      code: "IN_USE",
    });
  });

  it("mesmos riscos → sem exigência; data futura recusada (app e banco)", async () => {
    await move(GES_A_SAME, { assignmentEffectiveOn: daysAgo(1) });
    const [change] = await listAssignmentChanges(staff, I.employeeA);
    expect(change.assessments[0].outcome).toBe("unchanged");
    expect(change.riskChange?.status).toBe("not_required");
    const future = await move(I.gesA, {
      assignmentEffectiveOn: saoPauloDatePlus(1, today),
    });
    expect(future).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await listAssignmentChanges(staff, I.employeeA)).toHaveLength(1);
    await expect(
      asRuntime("owner", async (tx) => {
        await tx`select set_config('app.assignment_effective_on', ${saoPauloDatePlus(2, today)}, true)`;
        await tx`update employees set ges_id=${I.gesA} where id=${I.employeeA}`;
      }),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      asRuntime("owner", async (tx) => {
        await tx`select set_config('app.assignment_effective_on', 'ontem', true)`;
        await tx`update employees set ges_id=${I.gesA} where id=${I.employeeA}`;
      }),
    ).rejects.toMatchObject({ code: "22007" });
  });

  it("só inclusão: INSERT direto, UPDATE e DELETE recusados ao app_runtime", async () => {
    await move(GES_A2, { assignmentEffectiveOn: daysAgo(2) });
    const [change] = await listAssignmentChanges(staff, I.employeeA);
    await expect(
      asRuntime(
        "owner",
        (tx) =>
          tx`insert into employee_assignment_changes (org_id, company_id, employee_id, previous_company_id, previous_ges_id, new_ges_id, effective_on, recorded_by)
             values ('org_a', ${I.companyA}, ${I.employeeA}, ${I.companyA}, ${I.gesA}, ${GES_A2}, ${today}, 'owner')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    for (const stmt of [
      (tx: postgres.TransactionSql) =>
        tx`update employee_assignment_changes set effective_on=${daysAgo(9)} where id=${change.id}`,
      (tx: postgres.TransactionSql) =>
        tx`delete from employee_assignment_changes where id=${change.id}`,
      (tx: postgres.TransactionSql) =>
        tx`update assignment_change_risk_assessments set outcome='unchanged' where change_id=${change.id}`,
      (tx: postgres.TransactionSql) =>
        tx`delete from assignment_change_risk_assessments where change_id=${change.id}`,
    ])
      await expect(asRuntime("owner", stmt)).rejects.toMatchObject({ code: "42501" });
    // Avaliação "do sistema" forjada por SQL, ou "médica" sem ser o coordenador: recusada.
    await expect(
      asRuntime(
        "owner",
        (tx) =>
          tx`insert into assignment_change_risk_assessments (org_id, company_id, change_id, kind, outcome, justification, medico_id, actor_user_id)
             values ('org_a', ${I.companyA}, ${change.id}, 'medical_waiver', 'changed', ${JUSTIFICATION}, ${COORDINATOR}, 'owner')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("avaliação só do coordenador em vigor; prevalece a mais recente; cliente e outro tenant fora", async () => {
    await move(GES_A2, { assignmentEffectiveOn: daysAgo(3) });
    const [change] = await listAssignmentChanges(staff, I.employeeA);
    // A tela só mostra a ação a quem pode executá-la.
    expect(change.canAssess).toBe(false);
    expect((await listAssignmentChanges(coordinator, I.employeeA))[0].canAssess).toBe(
      true,
    );
    expect((await listAssignmentChanges(other, I.employeeA))[0].canAssess).toBe(false);
    const body = { kind: "medical_waiver", justification: JUSTIFICATION };
    for (const ctx of [owner, staff, other])
      await expect(
        recordRiskChangeAssessment(ctx, change.id, body),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    await expect(
      recordRiskChangeAssessment(coordinator, change.id, {
        ...body,
        justification: "curta",
      }),
    ).rejects.toMatchObject({ issues: expect.any(Array) });
    const waived = await recordRiskChangeAssessment(coordinator, change.id, body);
    expect(waived).toMatchObject({ status: "waived", basis: "medical" });
    const res = await ASSESS(
      req(coordinator, "POST", {
        kind: "medical_required",
        justification: JUSTIFICATION,
      }),
      params(change.id),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ status: "overdue" });
    // REST: cliente 403; outro tenant 404 (histórico, simulação e avaliação).
    expect((await HISTORY(req(client), params(I.employeeA))).status).toBe(403);
    expect((await HISTORY(req(ownerB), params(I.employeeA))).status).toBe(404);
    expect(
      (await PREVIEW(req(ownerB, "POST", { gesId: GES_A2 }), params(I.employeeA))).status,
    ).toBe(404);
    expect((await ASSESS(req(ownerB, "POST", body), params(change.id))).status).toBe(404);
    expect((await ASSESS(req(client, "POST", body), params(change.id))).status).toBe(403);
    // org_b não vê nada do histórico de org_a, nem por SQL.
    const [{ n }] = await asRuntime(
      "owner-b",
      (tx) => tx`select count(*)::int as n from employee_assignment_changes`,
      "org_b",
    );
    expect(n).toBe(0);
  });

  it("simulação antes de salvar: exige, não exige, GES de outra empresa recusado", async () => {
    expect(
      await previewAssignmentRiskChange(staff, I.employeeA, { gesId: GES_A2 }),
    ).toMatchObject({ medicine: true, outcome: "changed", examRequired: true });
    expect(
      await previewAssignmentRiskChange(staff, I.employeeA, { gesId: GES_A_SAME }),
    ).toMatchObject({ outcome: "unchanged", examRequired: false });
    const res = await PREVIEW(req(staff, "POST", { gesId: I.gesB }), params(I.employeeA));
    expect(res.status).toBe(422);
    // Nada gravado pela simulação.
    expect(await listAssignmentChanges(staff, I.employeeA)).toHaveLength(0);
  });

  it("módulos: só PGR registra histórico sem comparação; só Medicina fica a avaliar; troca de empresa", async () => {
    // Empresa só PGR (A3): sem histórico de lotação (revisão F6a, P1: só com Medicina na troca).
    await move(
      GES_ON_A3,
      {},
      { companyId: M.companyA3, fullName: "EXEMPLO Funcionário A3", cpf: "00000000003" },
      M.employeeA3,
    );
    expect(await listAssignmentChanges(staff, M.employeeA3)).toEqual([]);
    // Empresa só Medicina (A2), sem base de riscos: a comparação é "unknown" → a avaliar.
    await move(
      GES_ON_A2,
      {},
      { companyId: M.companyA2, fullName: "EXEMPLO Funcionário A2", cpf: "00000000002" },
      M.employeeA2,
    );
    const [onlyMed] = await listAssignmentChanges(staff, M.employeeA2);
    expect(onlyMed.assessments[0].outcome).toBe("unknown");
    expect(onlyMed.riskChange?.status).toBe("to_assess");
    // Troca de empresa (A → A2): não é mudança de riscos.
    const res = await UPDATE_EMPLOYEE(
      req(owner, "PUT", {
        ...employeeA,
        companyId: M.companyA2,
        gesId: "",
        jobRoleId: "",
        assignmentEffectiveOn: daysAgo(1),
      }),
      params(I.employeeA),
    );
    expect(res.status).toBe(200);
    const [companyChange] = await listAssignmentChanges(owner, I.employeeA);
    expect(companyChange).toMatchObject({
      previousCompanyId: I.companyA,
      companyId: M.companyA2,
      effectiveOn: daysAgo(1),
      assessments: [expect.objectContaining({ outcome: "company_change" })],
      riskChange: expect.objectContaining({ status: "not_required" }),
    });
  });

  it("retorno: vínculo cumprido com atraso exige motivo; o banco recusa atraso falso", async () => {
    const absence = await createAbsence(staff, I.employeeA, {
      cause: "illness",
      startsOn: "2026-02-01",
      endsOn: "2026-03-05",
    });
    await confirmReturn(staff, absence.id, { returnedOn: "2026-03-06" });
    const late = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "return_to_work",
      performedAt: "2026-03-10",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as never);
    const onTime = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "return_to_work",
      performedAt: "2026-03-06",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as never);
    await expect(
      linkReturnExam(staff, absence.id, { healthExamId: late.id }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      linkReturnExam(staff, absence.id, {
        healthExamId: late.id,
        late: { reason: "curto" },
      }),
    ).rejects.toMatchObject({ issues: expect.any(Array) });
    const linked = await linkReturnExam(staff, absence.id, {
      healthExamId: late.id,
      late: { reason: "Agenda da clínica fictícia indisponível." },
    });
    expect(linked.returnExamLink).toMatchObject({
      status: "linked_late",
      examId: late.id,
    });
    // Atraso declarado para exame feito no prazo: recusado (app e banco).
    await expect(
      linkReturnExam(staff, absence.id, {
        healthExamId: onTime.id,
        late: { reason: "Motivo fictício qualquer." },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      asRuntime(
        "staff",
        (tx) =>
          tx`update employee_absences set return_exam_id=${onTime.id}, return_exam_link_basis='late', return_exam_late_reason='Motivo fictício qualquer.' where id=${absence.id}`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // Desfazer limpa a base e o motivo.
    const unlinked = await linkReturnExam(staff, absence.id, { healthExamId: null });
    expect(unlinked.returnExamLink.status).not.toBe("linked_late");
    const [row] =
      await admin`select return_exam_link_basis, return_exam_late_reason from employee_absences where id=${absence.id}`;
    expect(row).toEqual({ return_exam_link_basis: null, return_exam_late_reason: null });
  });

  // ── Revisão independente da F6a ─────────────────────────────────────────────────────────
  /** Empresa só PGR (P) e empresa com Medicina (M), cada uma com 2 GES e funcionários. */
  async function seedReviewCompanies() {
    await admin.unsafe(`
      insert into companies (id, org_id, razao_social) values
        ('${COMPANY_P}','org_a','EXEMPLO Só PGR'), ('${COMPANY_M}','org_a','EXEMPLO Com Medicina');
      insert into company_modules (org_id, company_id, module, enabled) values
        ('org_a','${COMPANY_P}','pgr',true), ('org_a','${COMPANY_P}','medicine',false),
        ('org_a','${COMPANY_M}','pgr',true), ('org_a','${COMPANY_M}','medicine',true);
      insert into work_units (id, org_id, company_id, name, description) values
        ('${WU_P}','org_a','${COMPANY_P}','WU P','desc'), ('${WU_M}','org_a','${COMPANY_M}','WU M','desc');
      insert into ges (id, org_id, company_id, work_unit_id, name) values
        ('${GES_P1}','org_a','${COMPANY_P}','${WU_P}','GES P1'), ('${GES_P2}','org_a','${COMPANY_P}','${WU_P}','GES P2'),
        ('${GES_M1}','org_a','${COMPANY_M}','${WU_M}','GES M1'), ('${GES_M2}','org_a','${COMPANY_M}','${WU_M}','GES M2');
      insert into job_roles (id, org_id, company_id, title) values ('${ROLE_M}','org_a','${COMPANY_M}','Função M');
      insert into ges_job_roles (org_id, ges_id, job_role_id, worker_count) values ('org_a','${GES_M1}','${ROLE_M}',1);
      insert into employees (id, org_id, company_id, ges_id, full_name, cpf) values
        ('${EMP_P}','org_a','${COMPANY_P}','${GES_P1}','EXEMPLO P','00000000091'),
        ('${EMP_P2}','org_a','${COMPANY_P}','${GES_P2}','EXEMPLO P2','00000000092');
      insert into employees (id, org_id, company_id, ges_id, job_role_id, full_name, cpf) values
        ('${EMP_M}','org_a','${COMPANY_M}','${GES_M1}','${ROLE_M}','EXEMPLO M','00000000093');
    `);
  }
  const countHistory = async (employeeId: string) =>
    (
      await admin`select count(*)::int as n from employee_assignment_changes where employee_id=${employeeId}`
    )[0].n as number;

  it("P1: empresa só PGR não ganha histórico; exclusões de GES, funcionário e empresa seguem", async () => {
    await seedReviewCompanies();
    const base = { companyId: COMPANY_P, fullName: "EXEMPLO P", cpf: "00000000091" };
    expect((await move(GES_P2, {}, base, EMP_P)).ok).toBe(true);
    expect(await deleteGes("org_a", GES_P2)).toBe(true); // SET NULL em EMP_P e EMP_P2
    expect(await countHistory(EMP_P)).toBe(0);
    expect(await countHistory(EMP_P2)).toBe(0);
    expect(await deleteEmployee("org_a", EMP_P2)).toBe(true);
    // Empresa só PGR com GES e funcionário: exclusão continua funcionando.
    expect(await deleteCompany("org_a", COMPANY_P)).toBe(true);
  });

  it("P1: com Medicina, exclusão de GES ou função grava a troca (a avaliar) e guarda o funcionário", async () => {
    await seedReviewCompanies();
    expect(await deleteJobRole("org_a", ROLE_M)).toBe(true);
    expect(await deleteGes("org_a", GES_M1)).toBe(true);
    const history = await listAssignmentChanges(owner, EMP_M);
    expect(history.map((h) => h.origin).sort()).toEqual([
      "ges_deleted",
      "job_role_deleted",
    ]);
    expect(history.every((h) => h.riskChange?.status === "to_assess")).toBe(true);
    await expect(deleteEmployee("org_a", EMP_M)).rejects.toMatchObject({
      code: "IN_USE",
    });
    // Comportamento registrado: empresa com Medicina e histórico de lotação → IN_USE (409), não 500.
    await expect(deleteCompany("org_a", COMPANY_M)).rejects.toMatchObject({
      code: "IN_USE",
    });
  });

  it("P2: pendente com prazo anterior a hoje é atrasado em /pending-items, inclusive a avaliar", async () => {
    await move(
      GES_ON_A2,
      { assignmentEffectiveOn: daysAgo(2) },
      { companyId: M.companyA2, fullName: "EXEMPLO Funcionário A2", cpf: "00000000002" },
      M.employeeA2,
    );
    const items = await getPendingItems("org_a");
    expect(items.riskChangeExamsPending[0]).toMatchObject({ overdue: true });
    expect(items.riskChangeExamsOverdueTotal).toBe(1);
    expect(await providerCounts("risk_change_exams_pending")).toMatchObject({
      ok: true,
      value: { count: items.riskChangeExamsPendingTotal, overdue: 1 },
    });
  });

  it("P2: situação da mudança é a mesma na ficha e nas pendências (todas as mudanças do trabalhador)", async () => {
    await move(GES_A2, { assignmentEffectiveOn: daysAgo(10) });
    // Exame de mudança na empresa A feito DEPOIS da mudança seguinte (troca para A2, também com
    // Medicina): não cumpre a primeira mudança.
    await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "change_of_function",
      performedAt: daysAgo(3),
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as never);
    await UPDATE_EMPLOYEE(
      req(owner, "PUT", {
        ...employeeA,
        companyId: M.companyA2,
        gesId: "",
        jobRoleId: "",
        assignmentEffectiveOn: daysAgo(5),
      }),
      params(I.employeeA),
    );
    const history = await listAssignmentChanges(owner, I.employeeA);
    const first = history.find((h) => h.newGesId === GES_A2)!;
    expect(first.riskChange?.status).toBe("overdue");
    const year = today.slice(0, 4);
    const pending = await loadPendingSources(
      staff,
      I.companyA,
      { start: `${year}-01-01`, end: `${year}-12-31` },
      today,
    );
    expect(pending.onDemand).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "change_of_function", employeeId: I.employeeA }),
      ]),
    );
  });

  it("P2: vínculo com atraso só antes do afastamento seguinte; nit: motivo novo é gravado", async () => {
    const first = await createAbsence(staff, I.employeeA, {
      cause: "illness",
      startsOn: "2026-02-01",
      endsOn: "2026-03-05",
    });
    await confirmReturn(staff, first.id, { returnedOn: "2026-03-06" });
    const second = await createAbsence(staff, I.employeeA, {
      cause: "other",
      startsOn: "2026-04-01",
      endsOn: "2026-04-03",
    });
    await confirmReturn(staff, second.id, { returnedOn: "2026-04-04" });
    const july = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "return_to_work",
      performedAt: "2026-07-10",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as never);
    await expect(
      linkReturnExam(staff, first.id, {
        healthExamId: july.id,
        late: { reason: "Motivo fictício de atraso." },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      asRuntime(
        "staff",
        (tx) =>
          tx`update employee_absences set return_exam_id=${july.id}, return_exam_link_basis='late', return_exam_late_reason='Motivo fictício de atraso.' where id=${first.id}`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // Exame de março (antes do afastamento seguinte): aceito; motivo novo regravado.
    const march = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "return_to_work",
      performedAt: "2026-03-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as never);
    await linkReturnExam(staff, first.id, {
      healthExamId: march.id,
      late: { reason: "Motivo fictício número um." },
    });
    await linkReturnExam(staff, first.id, {
      healthExamId: march.id,
      late: { reason: "Motivo fictício número dois." },
    });
    const [row] =
      await admin`select return_exam_late_reason from employee_absences where id=${first.id}`;
    expect(row.return_exam_late_reason).toBe("Motivo fictício número dois.");
  });

  it("regressão (shared-company-records): edição sem membro na equipe não vira FORBIDDEN; fica a avaliar", async () => {
    // Sessão de owner sem linha em org_memberships (como nos testes de plataforma): a comparação
    // do sistema não é gravada (policy exige a equipe), mas a edição do RH nunca é bloqueada.
    (requireOfficeStaff as jest.Mock).mockResolvedValue({
      ...owner,
      userId: "sem-membro",
    });
    const result = await updateEmployeeAction(I.employeeA, {
      companyId: I.companyA,
      fullName: "Nome atualizado",
      cpf: "12345678901",
    });
    expect(result).toMatchObject({ ok: true });
    const [change] = await listAssignmentChanges(owner, I.employeeA);
    expect(change).toMatchObject({
      previousGesId: I.gesA,
      newGesId: null,
      assessments: [],
      riskChange: expect.objectContaining({ status: "to_assess" }),
    });
  });
});
