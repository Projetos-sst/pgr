/**
 * NOB-110 (F2c, frente 4): acesso mínimo às condições crônicas contra Postgres efêmero.
 * - Examinador só com exame NÃO anulado dos últimos 30 dias (data de São Paulo) lê e grava;
 *   fora da janela ou só com exame anulado (0108): servidor 403, Action FORBIDDEN, REST 403 e
 *   SQL direto do `app_runtime` com 0 linhas e escrita recusada.
 * - Coordenador do PCMSO em vigor mantém; ex-coordenador não; linha legada incoerente (trabalhador
 *   de outra empresa sem exame nela, C-14) não aparece nem para o coordenador.
 * - Owner, colaborador, cliente, médico sem relação e outro tenant continuam recusados.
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
import { formatCivilDate, todayInSaoPaulo } from "@/shared/dates";
import { CHRONIC_EXAMINER_WINDOW_DAYS } from "@/shared/domains/medicine/chronic-conditions";
import { addDays } from "@/shared/domains/medicine/nr7-schedule-rules";
import {
  annulHealthExam,
  createHealthExam,
  reinstateHealthExam,
} from "@/shared/db/repositories/health-exams";
import {
  confirmChronicPeriodicity,
  createChronicCondition,
  getChronicCondition,
  listChronicConditions,
  updateChronicCondition,
} from "@/shared/server/medicine/chronic-conditions-core";
import { listChronicConditionsAction } from "@/shared/server/actions/medicine/chronic-conditions";
import { getLiveNominalSchedule } from "@/shared/server/medicine/nominal-schedule-core";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  GET as LIST,
  POST as CREATE,
} from "@/app/api/v1/health-exams/[id]/chronic-conditions/route";
import {
  GET as SHOW,
  PUT as UPDATE,
} from "@/app/api/v1/health-exams/[id]/chronic-conditions/[conditionId]/route";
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
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000c1";
const EXAMINER = "aaaaaaaa-0000-4000-8000-0000000000c2";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-0000000000c3";
const COMPANY_A2 = "11111111-1111-4111-8111-1111111111c9";
const EMPLOYEE_A2 = "11111111-1111-4111-8111-1111111111e9";
const MARK = "EXEMPLO-CRONICA-F2C-SIGILOSA";
const today = todayInSaoPaulo();
const daysAgo = (n: number) => addDays(today, -n);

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

(enabled ? describe : describe.skip)(
  "F2c: acesso mínimo às condições crônicas (janela do examinador)",
  () => {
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
        (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '92001', 'physician', 'active'),
        (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '92002', 'physician', 'active'),
        (${OTHER_DOCTOR}, 'org_a', 'Dra. Outra Fictícia', '92003', 'physician', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
        values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
      await link(owner, COORDINATOR, {
        userId: "coord",
        reason: "Coordenadora fictícia.",
      });
      await link(owner, EXAMINER, { userId: "examiner", reason: "Examinador fictício." });
      await link(owner, OTHER_DOCTOR, { userId: "other-doc", reason: "Sem relação." });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
    });

    const examOn = (performedAt: string, doctorId = EXAMINER) =>
      createHealthExam("org_a", {
        employeeId: I.employeeA,
        doctorId,
        examType: "periodic",
        performedAt,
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
    const visibleTo = (
      actor: string,
      table = "employee_chronic_conditions",
      org = "org_a",
    ) =>
      asRuntime(
        actor,
        (tx) => tx.unsafe(`select count(*)::int as n from ${table}`),
        org,
      ).then((rows) => (rows as unknown as { n: number }[])[0].n);
    const forgeInsert = (actor: string, medico: string) =>
      asRuntime(
        actor,
        (tx) =>
          tx`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
            values ('org_a', ${I.companyA}, ${I.employeeA}, 'Forjada fictícia.', 'active', ${medico}, ${actor}, ${medico}, ${actor})`,
      );
    const forgeUpdate = (actor: string, medico: string, id: string) =>
      asRuntime(
        actor,
        (tx) =>
          tx`update employee_chronic_conditions set notes = 'Forjada fictícia.', updated_by = ${actor}, updated_by_medico_id = ${medico} where id = ${id} returning id`,
      ).then((rows) => (rows as unknown as unknown[]).length);

    it("examinador com exame de 10 dias: lê e grava (servidor, REST e SQL direto)", async () => {
      const exam = await examOn(daysAgo(10));
      const row = await createChronicCondition(examiner, exam.id, {
        description: `${MARK} condição recente`,
      });
      const listed = await listChronicConditions(examiner, exam.id);
      expect(listed).toMatchObject({
        basis: "examiner",
        accessUntil: addDays(daysAgo(10), CHRONIC_EXAMINER_WINDOW_DAYS),
      });
      expect(listed.conditions).toHaveLength(1);
      const res = await LIST(req(examiner), params(exam.id));
      expect(res.status).toBe(200);
      expect((await res.json()).accessUntil).toBe(daysAgo(-20));
      expect((await SHOW(req(examiner), params2(exam.id, row.id))).status).toBe(200);
      expect(
        (
          await UPDATE(
            req(examiner, "PUT", { description: "Atualizada pelo REST, fictícia." }),
            params2(exam.id, row.id),
          )
        ).status,
      ).toBe(200);
      expect(await visibleTo("examiner")).toBe(1);
      expect(await forgeUpdate("examiner", EXAMINER, row.id)).toBe(1);
      // Coordenador: sem prazo.
      expect(await listChronicConditions(coordinator, exam.id)).toMatchObject({
        basis: "coordinator",
        accessUntil: null,
      });
      // Trilha: a base registrada é a do acesso às condições.
      const trail = await admin<{ actor_user_id: string; basis: string }[]>`
        select distinct actor_user_id, basis from clinical_record_access_events
         where action in ('chronic_read','chronic_recorded') order by actor_user_id`;
      expect(trail).toEqual([
        { actor_user_id: "coord", basis: "coordinator" },
        { actor_user_id: "examiner", basis: "examiner" },
      ]);
    });

    it("examinador só com exame de 31+ dias: sem acesso (servidor, Action, REST e SQL direto)", async () => {
      const old = await examOn(daysAgo(31));
      // A condição foi registrada pela coordenadora em vigor (que mantém o acesso).
      const row = await createChronicCondition(coordinator, old.id, {
        description: `${MARK} condição registrada pela coordenação`,
      });
      await expect(listChronicConditions(examiner, old.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(getChronicCondition(examiner, old.id, row.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        createChronicCondition(examiner, old.id, { description: "Tentativa fictícia." }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        updateChronicCondition(examiner, old.id, row.id, { description: "Tentativa." }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      (requireOfficeStaff as jest.Mock).mockResolvedValue(examiner);
      const action = await listChronicConditionsAction(old.id);
      expect(action).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
      expect(JSON.stringify(action)).not.toContain(MARK);
      const res = await LIST(req(examiner), params(old.id));
      expect(res.status).toBe(403);
      const body = JSON.stringify(await res.json());
      expect(body).not.toContain(MARK);
      // Mensagem própria: prazo encerrado ontem (31 - 30 = 1 dia atrás), sem lista nem contagem.
      expect(body).toContain(`encerrado em ${formatCivilDate(daysAgo(1), "br")}`);
      expect(body).toContain("coordenador do PCMSO em vigor");
      expect((await SHOW(req(examiner), params2(old.id, row.id))).status).toBe(403);
      expect(
        (await CREATE(req(examiner, "POST", { description: "x" }), params(old.id)))
          .status,
      ).toBe(403);
      expect(
        (
          await UPDATE(
            req(examiner, "PUT", { description: "x" }),
            params2(old.id, row.id),
          )
        ).status,
      ).toBe(403);
      // Banco: 0 linhas, inclusão e alteração recusadas; o histórico segue a condição.
      expect(await visibleTo("examiner")).toBe(0);
      expect(await visibleTo("examiner", "employee_chronic_condition_events")).toBe(0);
      await expect(forgeInsert("examiner", EXAMINER)).rejects.toMatchObject({
        code: "42501",
      });
      expect(await forgeUpdate("examiner", EXAMINER, row.id)).toBe(0);
      // A coordenadora em vigor mantém.
      expect((await listChronicConditions(coordinator, old.id)).conditions).toHaveLength(
        1,
      );
      expect(await visibleTo("coord")).toBe(1);
    });

    it("dia 30 dentro, dia 31 fora (data de São Paulo)", async () => {
      const day30 = await examOn(daysAgo(30));
      await createChronicCondition(examiner, day30.id, {
        description: "Dia 30 fictício.",
      });
      expect(await visibleTo("examiner")).toBe(1);
      await admin`update health_exams set performed_at = ${daysAgo(31)} where id = ${day30.id}`;
      expect(await visibleTo("examiner")).toBe(0);
      await expect(listChronicConditions(examiner, day30.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    });

    it("examinador só de exame anulado (0108): sem acesso", async () => {
      const exam = await examOn(daysAgo(5));
      await createChronicCondition(coordinator, exam.id, {
        description: `${MARK} condição fictícia`,
      });
      await annulHealthExam(
        staff,
        exam.id,
        "Exame lançado no trabalhador errado, fictício.",
      );
      await expect(listChronicConditions(examiner, exam.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect((await LIST(req(examiner), params(exam.id))).status).toBe(403);
      expect(await visibleTo("examiner")).toBe(0);
      await expect(forgeInsert("examiner", EXAMINER)).rejects.toMatchObject({
        code: "42501",
      });
      expect(await visibleTo("coord")).toBe(1);
    });

    it("exame antigo não reabre pelo novo de outro médico; o novo exame do mesmo médico reabre", async () => {
      const old = await examOn(daysAgo(90));
      await createChronicCondition(coordinator, old.id, { description: "Fictícia." });
      await examOn(daysAgo(2), OTHER_DOCTOR);
      expect(await visibleTo("examiner")).toBe(0);
      expect(await visibleTo("other-doc")).toBe(1);
      const recent = await examOn(daysAgo(1));
      expect(await visibleTo("examiner")).toBe(1);
      // Pelo exame antigo na URL também (o acesso é do trabalhador na empresa, não do exame).
      expect((await listChronicConditions(examiner, old.id)).conditions).toHaveLength(1);
      expect((await listChronicConditions(examiner, recent.id)).conditions).toHaveLength(
        1,
      );
    });

    it("ex-coordenador não; coordenador de outra empresa não", async () => {
      const exam = await examOn(daysAgo(3));
      await createChronicCondition(examiner, exam.id, { description: "Fictícia." });
      await admin`update pcmso_coordinator_assignments set ends_on = '2026-01-31', end_reason = 'Troca fictícia.' where medico_id = ${COORDINATOR}`;
      await expect(listChronicConditions(coordinator, exam.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect(await visibleTo("coord")).toBe(0);
      await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_A2}, 'org_a', '33444555000177', 'A2 Fictícia Ltda')`;
      await admin`insert into company_modules (org_id, company_id, module, enabled) values ('org_a', ${COMPANY_A2}, 'medicine', true)`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
        values ('org_a', ${COMPANY_A2}, ${COORDINATOR}, '2026-02-01', 'owner')`;
      expect(await visibleTo("coord")).toBe(0);
    });

    it("legado incoerente (C-14): condição de trabalhador de outra empresa, sem exame nela, não aparece", async () => {
      await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_A2}, 'org_a', '33444555000177', 'A2 Fictícia Ltda')`;
      await admin`insert into employees (id, org_id, company_id, full_name, cpf) values (${EMPLOYEE_A2}, 'org_a', ${COMPANY_A2}, 'Func A2 Fictício', '55566677700')`;
      // Linha legada sintética (antes do gatilho da 0107): empresa A, trabalhador da A2.
      await admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
          values ('org_a', ${I.companyA}, ${EMPLOYEE_A2}, 'Legado incoerente fictício.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord')`;
      });
      expect(await visibleTo("coord")).toBe(0);
    });

    it("owner, colaborador, cliente, médico sem relação e outro tenant: recusados (controle)", async () => {
      const exam = await examOn(daysAgo(4));
      const row = await createChronicCondition(examiner, exam.id, {
        description: `${MARK} condição fictícia`,
      });
      for (const ctx of [owner, staff, other])
        await expect(listChronicConditions(ctx, exam.id)).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
      for (const ctx of [owner, staff, other, client]) {
        const res = await LIST(req(ctx), params(exam.id));
        expect(res.status).toBe(403);
        expect(JSON.stringify(await res.json())).not.toContain(MARK);
        expect((await SHOW(req(ctx), params2(exam.id, row.id))).status).toBe(403);
      }
      await expect(listChronicConditions(ownerB, exam.id)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect((await LIST(req(ownerB), params(exam.id))).status).toBe(404);
      for (const actor of ["owner", "staff", "client", "other-doc", ""])
        expect(await visibleTo(actor)).toBe(0);
      expect(await visibleTo("owner-b", "employee_chronic_conditions", "org_b")).toBe(0);
      // Sessão sem tenant: nada, sem erro.
      const noTenant = await runtime.begin(async (tx) => {
        await tx`select set_config('app.current_actor', 'examiner', true)`;
        return tx`select count(*)::int as n from employee_chronic_conditions`;
      });
      expect((noTenant as unknown as { n: number }[])[0].n).toBe(0);
    });

    it("anulação reativada (0108) devolve o acesso; anulada de novo, tira", async () => {
      const exam = await examOn(daysAgo(3));
      await createChronicCondition(examiner, exam.id, { description: "Fictícia." });
      await annulHealthExam(
        staff,
        exam.id,
        "Exame lançado no trabalhador errado, fictício.",
      );
      expect(await visibleTo("examiner")).toBe(0);
      await reinstateHealthExam(owner, exam.id, "Anulação feita por engano, fictício.");
      expect(await visibleTo("examiner")).toBe(1);
      expect((await listChronicConditions(examiner, exam.id)).conditions).toHaveLength(1);
    });

    it("contrato TS x SQL, função SECURITY INVOKER com search_path fixo e EXECUTE só para o app_runtime", async () => {
      const [{ days }] = (await asRuntime(
        "examiner",
        (tx) => tx`select public.chronic_examiner_window_days() as days`,
      )) as unknown as { days: number }[];
      expect(days).toBe(CHRONIC_EXAMINER_WINDOW_DAYS);
      const fns = await admin<
        {
          proname: string;
          prosecdef: boolean;
          proconfig: string[];
          public_exec: boolean;
          runtime_exec: boolean;
        }[]
      >`select proname, prosecdef, proconfig,
          has_function_privilege('public', p.oid, 'EXECUTE') as public_exec,
          has_function_privilege('app_runtime', p.oid, 'EXECUTE') as runtime_exec
          from pg_proc p where pronamespace = 'public'::regnamespace
           and proname in ('chronic_access_medico_ids', 'chronic_examiner_window_days')
         order by proname`;
      expect(fns).toEqual([
        {
          proname: "chronic_access_medico_ids",
          prosecdef: false,
          proconfig: ["search_path=public, pg_temp"],
          public_exec: false,
          runtime_exec: true,
        },
        {
          proname: "chronic_examiner_window_days",
          prosecdef: false,
          proconfig: ["search_path=public, pg_temp"],
          public_exec: false,
          runtime_exec: true,
        },
      ]);
      // Outro tenant ou sem tenant: conjunto vazio, sem erro.
      const exam = await examOn(daysAgo(1));
      const ids = (org: string | null) =>
        runtime
          .begin(async (tx) => {
            if (org !== null)
              await tx`select set_config('app.current_org', ${org}, true)`;
            await tx`select set_config('app.current_actor', 'examiner', true)`;
            return tx`select count(*)::int as n from public.chronic_access_medico_ids('org_a', ${I.companyA}::uuid, ${I.employeeA}::uuid)`;
          })
          .then((rows) => (rows as unknown as { n: number }[])[0].n);
      expect(await ids("org_a")).toBe(1);
      expect(await ids("org_b")).toBe(0);
      expect(await ids("")).toBe(0);
      expect(await ids(null)).toBe(0);
      expect(exam.id).toBeTruthy();
    });

    it("fadiga (D4.3): o predicado antigo continua, sem a janela das condições crônicas", async () => {
      const policies = await admin<
        { policyname: string; qual: string | null; with_check: string | null }[]
      >`
        select policyname, qual, with_check from pg_policies
         where tablename = 'fatigue_checkins' and policyname in ('fatigue_checkins_clinician', 'fatigue_checkins_insert')`;
      expect(policies).toHaveLength(2);
      for (const p of policies) {
        const text = `${p.qual ?? ""} ${p.with_check ?? ""}`;
        expect(text).not.toContain("chronic_access_medico_ids");
        expect(text).toContain("actor_clinical_medico_ids");
        expect(text).not.toContain("annulled_at");
      }
    });

    it("cronograma (D4.4): condição crônica ativa com periodicidade confirmada não muda o cronograma nominal", async () => {
      await admin`update companies set cnae='4120-4', main_activity='Construção de edifícios', risk_grade=3 where id=${I.companyA}`;
      await admin`update risks set noxious_agent_code='02.01.001', possible_injuries='Perda auditiva induzida por ruído' where id=${I.riskA}`;
      await admin`update employees set admission_date='2025-03-10' where id=${I.employeeA}`;
      const source = await registerMedicalRiskSource(owner, I.companyA, {
        kind: "internal",
        pgrId: I.pgrA,
      });
      await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
      const plan = await createDraft(staff, I.companyA);
      const [item] = (await getPlan(staff, plan.id)).items;
      await decideItem(coordinator, plan.id, item.id, {
        decision: "kept",
        periodicity: "Admissional, anual e demissional",
      });
      await approve(coordinator, plan.id, { note: "Aprovação fictícia." });
      const exam = await examOn(daysAgo(3));
      const before = await getLiveNominalSchedule(owner, I.companyA);
      expect(before.plan).not.toBeNull();
      expect(before.schedule.rows.length).toBeGreaterThan(0);
      const row = await createChronicCondition(examiner, exam.id, {
        description: `${MARK} condição ativa`,
        status: "active",
        followUpPeriodicityMonths: 6,
      });
      await confirmChronicPeriodicity(coordinator, exam.id, row.id, {
        followUpPeriodicityMonths: 6,
      });
      const after = await getLiveNominalSchedule(owner, I.companyA);
      expect(after).toEqual(before);
      expect(JSON.stringify(after)).not.toContain(MARK);
    });
  },
);
