/**
 * Cronograma anual de ações do PCMSO (NOB-110, F5a) pelas Server Actions e pelo REST, contra
 * Postgres efêmero: ciclo de março (mês ≠ janeiro) com sobreposição (VALIDATION) e mesmo mês
 * (DUPLICATE), ações sugeridas idempotentes, aprovação com metas congeladas "na abertura do ciclo",
 * reprogramação com histórico (original intacto), realização manual com evidência, justificativa,
 * realizado a partir de fato (exame registrado) e campanha concluída, indicadores com denominador
 * escrito, pendências (JSON e CSV), exclusão só em rascunho (204/422), IN_USE (campanha e
 * funcionário), isolamento entre tenants (404), perfil cliente (403), Medicina desligada e
 * `?cycleId=` no cronograma nominal. Dados fictícios.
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
jest.mock("@/shared/integrations/pdf/gotenberg", () => ({ htmlToPdf: jest.fn() }));
jest.mock("@/shared/integrations/storage/company-logo-storage", () => ({
  downloadCompanyLogo: jest.fn(),
}));
// Repositório real; `baselineCycle` embrulhado para simular mudança concorrente do plano de exames.
jest.mock("@/shared/db/repositories/pcmso-action-schedule", () => {
  const actual = jest.requireActual("@/shared/db/repositories/pcmso-action-schedule");
  return { ...actual, baselineCycle: jest.fn(actual.baselineCycle) };
});
import { ForbiddenError } from "@/shared/auth/errors";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { deleteEmployee } from "@/shared/db/repositories/employees";
import * as scheduleRepo from "@/shared/db/repositories/pcmso-action-schedule";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import {
  createHealthCampaign,
  deleteHealthCampaign,
  recordHealthCampaignExecution,
  updateHealthCampaign,
} from "@/shared/server/medicine/health-campaigns-core";
import {
  actionCycleHistory,
  baselineActionCycle,
  createActionCycle,
  createScheduleAction,
  deleteScheduleAction,
  getActionScheduleView,
  listActionSchedulePending,
  recordScheduleEvent,
  suggestDefaultActionsForCycle,
  voidScheduleEvent,
} from "@/shared/server/medicine/pcmso-action-schedule-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  generateDocument,
  getDocument,
} from "@/shared/server/medicine/pcmso-document-core";
import { getPcmsoReadinessOn } from "@/shared/server/medicine/pcmso-readiness-core";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import type { PcmsoContent } from "@/shared/domains/medicine/pcmso-composition";
import { PCMSO_ANNUAL_SCHEDULE_DRAFT_NOTICE } from "@/shared/domains/medicine/action-schedule-documents";
import {
  createActionCycleAction,
  listActionCyclesAction,
  recordScheduleEventAction,
  updateActionCycleAction,
  updateScheduleActionAction,
} from "@/shared/server/actions/medicine/pcmso-action-schedule";
import {
  GET as LIST_CYCLES,
  POST as CREATE_CYCLE,
} from "@/app/api/v1/companies/[id]/pcmso-action-cycles/route";
import {
  DELETE as DELETE_CYCLE,
  GET as SHOW_CYCLE,
  PUT as UPDATE_CYCLE,
} from "@/app/api/v1/pcmso-action-cycles/[cycleId]/route";
import { POST as SUGGEST } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/suggestions/route";
import { POST as BASELINE } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/baseline/route";
import { GET as VIEW } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/view/route";
import { GET as PENDING } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/pending/route";
import { GET as HISTORY } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/history/route";
import { GET as PDF } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/pdf/route";
import { GET as DEPENDENTS } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/dependents/route";
import { POST as CLOSE } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/close/route";
import { POST as CREATE_ACTION } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/actions/route";
import {
  DELETE as DELETE_ACTION,
  GET as SHOW_ACTION,
} from "@/app/api/v1/pcmso-schedule-actions/[actionId]/route";
import { POST as RECORD } from "@/app/api/v1/pcmso-schedule-actions/[actionId]/events/route";
import { POST as VOID } from "@/app/api/v1/pcmso-schedule-events/[eventId]/void/route";
import { GET as NOMINAL } from "@/app/api/v1/companies/[id]/pcmso-schedule/route";
import { linkByInvitation as link } from "../_helpers/professional-link";
import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const staff: TenantContext = { ...owner, userId: "staff", role: "collaborator" };
const doctor: TenantContext = { ...owner, userId: "doctor", role: "collaborator" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const MEDICO = "aaaaaaaa-0000-4000-8000-000000000a91";
const EMPLOYEE_C = "aaaaaaaa-0000-4000-8000-000000000e91";

const MANUAL = {
  category: "educational",
  sourceKind: "manual",
  what: "Palestra sobre ergonomia (EXEMPLO)",
  who: "Técnica de segurança fictícia",
  how: "Palestra presencial de 30 minutos",
  where: "Refeitório da unidade fictícia",
  why: "Ação educativa prevista no PCMSO (texto fictício).",
  plannedMonths: ["2026-05"],
};

const req = (ctx: TenantContext, method = "GET", body?: unknown, query = "") =>
  new NextRequest(`http://localhost/api/v1/x${query}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const company = (id: string = I.companyA) => ({ params: Promise.resolve({ id }) });
const cycleP = (cycleId: string) => ({ params: Promise.resolve({ cycleId }) });
const actionP = (actionId: string) => ({ params: Promise.resolve({ actionId }) });
const eventP = (eventId: string) => ({ params: Promise.resolve({ eventId }) });

(enabled ? describe : describe.skip)("cronograma anual de ações do PCMSO (F5a)", () => {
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('client','c@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  async function cycle(start = "2026-03") {
    return createActionCycle(staff, I.companyA, { startMonth: start });
  }

  it("ciclo de março: 12 meses, sobreposição → VALIDATION, mesmo mês → DUPLICATE (Server Action e REST)", async () => {
    const created = await createActionCycleAction(I.companyA, { startMonth: "2026-03" });
    if (!created.ok) throw new Error(created.error.message);
    expect(created.data).toMatchObject({
      startMonth: "2026-03-01",
      endMonth: "2027-02-01",
      status: "draft",
      createdBy: "staff",
    });
    const overlap = await createActionCycleAction(I.companyA, { startMonth: "2026-08" });
    expect(!overlap.ok && overlap.error.code).toBe("VALIDATION");
    const same = await CREATE_CYCLE(
      req(staff, "POST", { startMonth: "2026-03" }),
      company(),
    );
    expect(same.status).toBe(409);
    const next = await CREATE_CYCLE(
      req(staff, "POST", { startMonth: "2027-03" }),
      company(),
    );
    expect(next.status).toBe(201);
    const list = await listActionCyclesAction(I.companyA);
    expect(list.ok && list.data.cycles.map((c) => c.startMonth)).toEqual([
      "2026-03-01",
      "2027-03-01",
    ]);
    const bad = await CREATE_CYCLE(
      req(staff, "POST", { startMonth: "2026-13" }),
      company(),
    );
    expect(bad.status).toBe(422);
  });

  it("reprogramação cria histórico e preserva o original; realização manual com evidência; justificativa; anulação", async () => {
    const c = await cycle();
    const action = await createScheduleAction(staff, c.id, MANUAL);
    expect(action.plannedMonths).toEqual(["2026-05-01"]);
    // Rascunho: registros recusados.
    await expect(
      recordScheduleEvent(staff, action.id, {
        kind: "note",
        reason: "Nota antes da aprovação",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const base = await BASELINE(req(staff, "POST", { confirm: true }), cycleP(c.id));
    expect(base.status).toBe(201);
    expect(
      (await BASELINE(req(staff, "POST", { confirm: true }), cycleP(c.id))).status,
    ).toBe(422);

    const first = await RECORD(
      req(staff, "POST", {
        kind: "rescheduled",
        slotMonth: "2026-05",
        toMonth: "2026-06",
        reason: "Feriado prolongado na unidade (EXEMPLO)",
      }),
      actionP(action.id),
    );
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({
      fromMonth: "2026-05-01",
      toMonth: "2026-06-01",
      recordedBy: "staff",
    });
    const second = await recordScheduleEvent(staff, action.id, {
      kind: "rescheduled",
      slotMonth: "2026-05",
      toMonth: "2026-07",
      reason: "Palestrante indisponível (EXEMPLO)",
    });
    expect(second.fromMonth).toBe("2026-06-01");
    const voided = await VOID(
      req(staff, "POST", { reason: "Reprogramação registrada por engano (EXEMPLO)" }),
      eventP(second.id),
    );
    expect(voided.status).toBe(201);
    expect(
      (
        await VOID(
          req(staff, "POST", { reason: "Segunda anulação do mesmo registro" }),
          eventP(second.id),
        )
      ).status,
    ).toBe(409);
    const [row] =
      await admin`select planned_months::text from pcmso_schedule_actions where id=${action.id}`;
    expect(row.planned_months).toBe("{2026-05-01}");

    // Junho já terminou (hoje é depois): justificativa aceita; data futura na realização recusada.
    const justified = await recordScheduleEventAction(action.id, {
      kind: "justified",
      slotMonth: "2026-05",
      reason: "Atraso por reforma do refeitório (EXEMPLO)",
    });
    expect(justified.ok).toBe(true);
    const future = await recordScheduleEventAction(action.id, {
      kind: "performed",
      slotMonth: "2026-05",
      performedOn: "2099-01-01",
      evidenceReference: "Lista de presença EXEMPLO",
    });
    expect(!future.ok && future.error.code).toBe("VALIDATION");
    await recordScheduleEvent(staff, action.id, {
      kind: "performed",
      slotMonth: "2026-05",
      performedOn: "2026-07-10",
      evidenceReference: "Lista de presença EXEMPLO nº 12",
    });
    // Referência = hoje (padrão): a visão só enxerga registros gravados até a referência, e estes
    // foram gravados agora.
    const view = await getActionScheduleView(staff, c.id, {});
    const line = view.rows.find((r) => r.actionId === action.id)!;
    expect(line.slots[0]).toMatchObject({ original: "2026-05", current: "2026-06" });
    expect(line.status).toBe("done_late");
    expect(line.reschedules).toHaveLength(1);
    const i1 = view.indicators.find((i) => i.key === "I1")!;
    expect(i1.denominator).toBeGreaterThan(0);
    expect(i1.text).toMatch(/÷/);
    expect(i1.denominatorLabel.length).toBeGreaterThan(0);

    const history = await actionCycleHistory(staff, c.id);
    expect(history.map((e) => e.kind)).toEqual([
      "baselined",
      "rescheduled",
      "rescheduled",
      "voided",
      "justified",
      "performed",
    ]);
    const restHistory = await HISTORY(req(staff), cycleP(c.id));
    expect((await restHistory.json()).length).toBe(6);
  });

  it("sob demanda fica sem data; ações sugeridas idempotentes; campanha concluída realiza a ação; IN_USE ao excluir a campanha", async () => {
    const campaign = await createHealthCampaign(staff, I.companyA, {
      theme: "Vacinação contra influenza (fictícia)",
      periodStart: "2026-04-01",
      periodEnd: "2026-05-31",
      targetAudience: "Todos os trabalhadores",
      responsibleName: "Enfermeira fictícia",
    });
    const c = await cycle();
    const first = await SUGGEST(req(staff, "POST"), cycleP(c.id));
    expect(first.status).toBe(201);
    const { created } = await first.json();
    const again = await SUGGEST(req(staff, "POST"), cycleP(c.id));
    expect(again.status).toBe(200);
    expect((await again.json()).created).toEqual([]);
    const onDemand = created.filter(
      (a: { sourceKind: string }) => a.sourceKind === "on_demand_exams",
    );
    expect(onDemand.length).toBeGreaterThan(0);
    for (const a of onDemand) expect(a.plannedMonths).toEqual([]);
    const linked = created.find(
      (a: { healthCampaignId: string | null }) => a.healthCampaignId === campaign.id,
    );
    expect(linked).toMatchObject({
      category: "immunization",
      plannedMonths: ["2026-04-01", "2026-05-01"],
    });
    await expect(
      deleteHealthCampaign(staff, I.companyA, campaign.id),
    ).rejects.toMatchObject({
      code: "IN_USE",
    });
    // Sem plano de exames aprovado, as metas nominais não são estimadas: a aprovação recusa.
    await expect(
      baselineActionCycle(staff, c.id, { confirm: true }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
    });
    for (const a of created.filter(
      (x: { sourceKind: string }) => x.sourceKind === "nominal_exams",
    ))
      await deleteScheduleAction(staff, a.id);
    await baselineActionCycle(staff, c.id, { confirm: true });
    await updateHealthCampaign(staff, I.companyA, campaign.id, {
      theme: "Vacinação contra influenza (fictícia)",
      periodStart: "2026-04-01",
      periodEnd: "2026-05-31",
      targetAudience: "Todos os trabalhadores",
      responsibleName: "Enfermeira fictícia",
      status: "in_progress",
    });
    await recordHealthCampaignExecution(staff, I.companyA, campaign.id, {
      performedOn: "2026-04-20",
      executionRecord: "Aplicação coletiva (EXEMPLO), sem registro individual.",
      participantsCount: 30,
    });
    const view = await getActionScheduleView(staff, c.id, { asOf: "2026-12-01" });
    const row = view.rows.find((r) => r.actionId === linked.id)!;
    expect(row.status.startsWith("done_")).toBe(true);
    const demandRow = view.rows.find((r) => r.actionId === onDemand[0].id)!;
    expect(demandRow.status).toBe("on_demand");
    // Realização manual em fonte automática → VALIDATION (gatilho).
    const manual = await RECORD(
      req(staff, "POST", {
        kind: "performed",
        slotMonth: "2026-04",
        performedOn: "2026-04-20",
        evidenceReference: "Ata EXEMPLO",
      }),
      actionP(linked.id),
    );
    expect(manual.status).toBe(422);
  });

  describe("metas nominais", () => {
    beforeEach(async () => {
      await admin`update companies set cnae='4120-4', main_activity='Construção de edifícios', risk_grade=3 where id=${I.companyA}`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status)
        values (${MEDICO}, 'org_a', 'Dra. Coordenadora Fictícia', '68091', 'physician', 'MA', '968', 'internal', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
        values ('org_a', ${I.companyA}, ${MEDICO}, '2025-01-01', 'owner')`;
      await admin`update risks set noxious_agent_code='02.01.001', possible_injuries='Perda auditiva induzida por ruído' where id=${I.riskA}`;
      const source = await registerMedicalRiskSource(owner, I.companyA, {
        kind: "internal",
        pgrId: I.pgrA,
      });
      await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
      await link(owner, MEDICO, {
        userId: "doctor",
        reason: "Coordenadora com acesso próprio.",
      });
      await admin`update employees set admission_date='2024-01-10' where id=${I.employeeA}`;
      const plan = await createDraft(staff, I.companyA);
      const [item] = (await getPlan(staff, plan.id)).items;
      await decideItem(doctor, plan.id, item.id, {
        decision: "kept",
        periodicity: "Admissional, anual e demissional",
      });
      await approve(doctor, plan.id, { note: "Aprovação fictícia." });
    });

    it("plano de exames trocado durante a aprovação: VALIDATION pedindo nova tentativa; a nova tentativa aprova", async () => {
      const c = await cycle();
      await suggestDefaultActionsForCycle(staff, c.id);
      const actual = jest.requireActual(
        "@/shared/db/repositories/pcmso-action-schedule",
      ) as typeof scheduleRepo;
      (scheduleRepo.baselineCycle as jest.Mock).mockImplementationOnce(
        async (...args: Parameters<typeof actual.baselineCycle>) => {
          // Entre a leitura e a escrita travada, a coordenadora aprova nova versão do plano.
          const next = await createDraft(staff, I.companyA);
          for (const it of (await getPlan(staff, next.id)).items)
            await decideItem(doctor, next.id, it.id, {
              decision: "kept",
              periodicity: "Admissional, anual e demissional",
            });
          await approve(doctor, next.id, { note: "Nova versão fictícia." });
          return actual.baselineCycle(...args);
        },
      );
      await expect(
        baselineActionCycle(staff, c.id, { confirm: true }),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: scheduleRepo.BASELINE_CHANGED_MESSAGE,
      });
      const [{ n }] =
        await admin`select count(*)::int as n from pcmso_schedule_exam_targets where cycle_id=${c.id}`;
      expect(n).toBe(0);
      const done = await baselineActionCycle(staff, c.id, { confirm: true });
      expect(done.status).toBe("baselined");
      const [event] =
        await admin`select snapshot from pcmso_schedule_events where cycle_id=${c.id} and kind='baselined'`;
      const [plan] =
        await admin`select id, version from medical_exam_plans where org_id='org_a' and company_id=${I.companyA} and status='approved'`;
      expect(event.snapshot.plan).toEqual({ id: plan.id, version: plan.version });
    });

    it("aprovação congela metas na abertura do ciclo e o exame registrado realiza a meta; ?cycleId= no nominal; IN_USE no funcionário com meta", async () => {
      const [exam] =
        await admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
          values ('org_a', ${I.employeeA}, ${I.companyA}, 'registered', 'periodic', '2025-06-10', 'fit') returning id`;
      await admin`insert into health_exam_procedures (org_id, company_id, health_exam_id, procedure_code, performed_at, result_status, result_interpretation, created_by)
        select 'org_a', ${I.companyA}, ${exam.id}, procedure_code, '2025-06-10', 'available', 'normal', 'staff'
        from medical_exam_plan_items where org_id='org_a' and procedure_code <> '0295' limit 1`;
      const c = await cycle();
      await suggestDefaultActionsForCycle(staff, c.id);
      await baselineActionCycle(staff, c.id, { confirm: true });
      const targets =
        await admin`select procedure_code, exam_type, due_month::text, basis, carried_over from pcmso_schedule_exam_targets`;
      expect(targets.length).toBeGreaterThan(0);
      const [event] =
        await admin`select snapshot from pcmso_schedule_events where kind='baselined'`;
      expect(event.snapshot.basis).toMatchObject({ factsBefore: "2026-03-01" });
      expect(JSON.stringify(event.snapshot)).not.toContain("Func A");

      const target = targets[0];
      const [fact] =
        await admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
          values ('org_a', ${I.employeeA}, ${I.companyA}, 'registered', ${target.exam_type}, '2026-11-20', 'fit') returning id`;
      if (target.procedure_code !== "0295")
        await admin`insert into health_exam_procedures (org_id, company_id, health_exam_id, procedure_code, performed_at, result_status, result_interpretation, created_by)
          values ('org_a', ${I.companyA}, ${fact.id}, ${target.procedure_code}, '2026-11-20', 'available', 'normal', 'staff')`;
      const res = await VIEW(
        req(staff, "GET", undefined, "?asOf=2026-12-01"),
        cycleP(c.id),
      );
      // `restHandler` lê a query do próprio pedido.
      expect(res.status).toBe(200);
      const view = await getActionScheduleView(staff, c.id, { asOf: "2026-12-01" });
      const examRows = view.rows.filter((r) => r.exam && r.exam.targets > 0);
      expect(examRows.length).toBeGreaterThan(0);
      expect(examRows.some((r) => (r.exam?.realizedUntilRef ?? 0) >= 1)).toBe(true);
      expect(view.basis).toMatch(/registros anteriores a 01\/03\/2026/);

      const pending = await PENDING(
        req(staff, "GET", undefined, "?format=csv"),
        cycleP(c.id),
      );
      expect(pending.headers.get("content-type")).toMatch(/text\/csv/);
      const json = await listActionSchedulePending(staff, c.id, { asOf: "2026-12-01" });
      expect(Array.isArray(json.items)).toBe(true);

      const nominal = await NOMINAL(
        new NextRequest(
          `http://localhost/api/v1/companies/${I.companyA}/pcmso-schedule?cycleId=${c.id}`,
          {
            headers: {
              "x-dev-tenant": "org_a",
              "x-dev-user": "staff",
              "x-dev-role": "collaborator",
            },
          },
        ),
        company(),
      );
      expect(nominal.status).toBe(200);
      expect((await nominal.json()).cycle).toMatchObject({ start: "2026-03-01" });

      // Funcionário só com meta congelada (sem exame) não é excluído.
      await admin`insert into employees (id, org_id, company_id, full_name, cpf, admission_date) values (${EMPLOYEE_C}, 'org_a', ${I.companyA}, 'Func C', '98765432100', '2026-01-05')`;
      const draft = await cycle("2027-03");
      const [nominalAction] =
        await admin`select id from pcmso_schedule_actions where cycle_id=${c.id} and source_kind='nominal_exams' and exam_scope='clinical' limit 1`;
      if (nominalAction) {
        const created = await createScheduleAction(staff, draft.id, {
          category: "occupational_exams",
          sourceKind: "nominal_exams",
          examType: "periodic",
          examScope: "clinical",
          what: "Exames clínicos periódicos (EXEMPLO)",
          who: "Médicos examinadores",
          how: "Conforme o plano",
          where: "Clínica fictícia",
          why: "NR-7 7.5.8 (texto fictício).",
        });
        await admin`insert into pcmso_schedule_exam_targets (org_id, company_id, cycle_id, action_id, employee_id, exam_type, procedure_code, due_month, basis, basis_date, created_by)
          values ('org_a', ${I.companyA}, ${draft.id}, ${created.id}, ${EMPLOYEE_C}, 'periodic', '0295', '2027-03-01', 'admission', '2026-01-05', 'staff')`;
        await expect(deleteEmployee("org_a", EMPLOYEE_C)).rejects.toMatchObject({
          code: "IN_USE",
        });
      }
    });

    it("F5b: PCMSO v8 com o ciclo (rascunho → faixa; aprovado → programado, sem nomes); avisos de prontidão; PDF de acompanhamento", async () => {
      const c = await cycle("2026-11");
      await suggestDefaultActionsForCycle(staff, c.id);
      await createScheduleAction(staff, c.id, { ...MANUAL, plannedMonths: ["2027-02"] });
      const warnings = async () =>
        (
          await getPcmsoReadinessOn(staff, I.companyA, "2026-11-15", {
            cycleStart: "2026-11-01",
          })
        ).items
          .filter((i) => i.code.startsWith("annual_schedule"))
          .map((i) => [i.code, i.severity]);
      expect(await warnings()).toEqual([["annual_schedule_not_baselined", "warning"]]);

      const draftDoc = await generateDocument(staff, I.companyA, {
        cycleStart: "2026-11-01",
      });
      const draft = (await getDocument(staff, draftDoc.id)).content as PcmsoContent;
      expect(draft.schemaVersion).toBe(8);
      expect(draft.annualActionSchedule).toMatchObject({
        source: "registered_cycle",
        cycleStatus: "draft",
        baselinedAt: null,
        notice: PCMSO_ANNUAL_SCHEDULE_DRAFT_NOTICE,
      });

      await baselineActionCycle(staff, c.id, { confirm: true });
      expect(await warnings()).toEqual([]);
      const doc = await generateDocument(staff, I.companyA, { cycleStart: "2026-11-01" });
      const content = (await getDocument(staff, doc.id)).content as PcmsoContent;
      const a = content.annualActionSchedule;
      if (a.source !== "registered_cycle") throw new Error("esperado ciclo cadastrado");
      expect(a).toMatchObject({
        startMonth: "2026-11",
        endMonth: "2027-10",
        cycleStatus: "baselined",
        notice: null,
      });
      expect(a.months[0].label).toBe("11/26");
      const manual = a.rows.find((r) => r.action === MANUAL.what)!;
      expect(manual.cells).toEqual(["", "", "", "P", "", "", "", "", "", "", "", ""]);
      expect(a.plan5w1h.map((p) => p.what)).toContain(MANUAL.what);
      const text = JSON.stringify(a);
      for (const secret of ["Func A", "12345678901", I.employeeA])
        expect(text).not.toContain(secret);

      (htmlToPdf as jest.Mock).mockResolvedValue(Buffer.from("%PDF-1.4 EXEMPLO"));
      const res = await PDF(
        req(staff, "GET", undefined, "?asOf=2026-12-01"),
        cycleP(c.id),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/pdf");
      expect(res.headers.get("content-disposition")).toContain(
        "cronograma-anual-2026-11.pdf",
      );
      expect(res.headers.get("cache-control")).toBe("no-store");
      const [html, , options] = (htmlToPdf as jest.Mock).mock.calls[0];
      expect(html).toContain("PRÉVIA");
      expect(html).toContain("Palestra sobre ergonomia (EXEMPLO)");
      for (const secret of ["Func A", "12345678901", I.employeeA])
        expect(html).not.toContain(secret);
      expect(options.page).toMatchObject({ paperWidth: "11.7", paperHeight: "8.27" });
      expect((await PDF(req(ownerB), cycleP(c.id))).status).toBe(404);
      expect((await PDF(req(client), cycleP(c.id))).status).toBe(403);
      expect((await PDF(req(staff), cycleP("not-a-uuid"))).status).toBe(422);
      // Referência futura: meses que ainda não chegaram não podem aparecer como atrasados.
      for (const route of [PDF, VIEW, PENDING]) {
        const future = await route(
          req(staff, "GET", undefined, "?asOf=2999-01-01"),
          cycleP(c.id),
        );
        expect(future.status).toBe(422);
        expect(JSON.stringify(await future.json())).toMatch(/futura/);
      }
    });
  });

  it("exclusão só em rascunho (204/422); dependentes; encerramento", async () => {
    const c = await cycle();
    const action = await createScheduleAction(staff, c.id, MANUAL);
    const deps = await DEPENDENTS(req(staff), cycleP(c.id));
    expect(await deps.json()).toEqual({ actions: 1, examTargets: 0, events: 0 });
    expect((await DELETE_ACTION(req(staff, "DELETE"), actionP(action.id))).status).toBe(
      204,
    );
    const kept = await createScheduleAction(staff, c.id, MANUAL);
    await baselineActionCycle(staff, c.id, { confirm: true });
    expect((await DELETE_ACTION(req(staff, "DELETE"), actionP(kept.id))).status).toBe(
      422,
    );
    expect((await DELETE_CYCLE(req(staff, "DELETE"), cycleP(c.id))).status).toBe(422);
    const put = await UPDATE_CYCLE(
      req(staff, "PUT", { startMonth: "2026-04" }),
      cycleP(c.id),
    );
    expect(put.status).toBe(422);
    const closed = await CLOSE(req(staff, "POST"), cycleP(c.id));
    expect(closed.status).toBe(201);
    expect((await closed.json()).status).toBe("closed");
    const late = await CREATE_ACTION(req(staff, "POST", MANUAL), cycleP(c.id));
    expect(late.status).toBe(422);
    const draft = await cycle("2027-03");
    expect((await DELETE_CYCLE(req(staff, "DELETE"), cycleP(draft.id))).status).toBe(204);
  });

  it("troca do mês inicial em rascunho com 0, 1 e 2+ ações (REST e Server Action)", async () => {
    const c = await cycle("2026-03");
    const none = await UPDATE_CYCLE(
      req(staff, "PUT", { startMonth: "2026-04" }),
      cycleP(c.id),
    );
    expect(none.status).toBe(200);
    expect((await none.json()).startMonth).toBe("2026-04-01");

    await createScheduleAction(staff, c.id, MANUAL); // maio/2026
    const one = await updateActionCycleAction(c.id, { startMonth: "2026-02" });
    if (!one.ok) throw new Error(one.error.message);
    expect(one.data).toMatchObject({ startMonth: "2026-02-01", endMonth: "2027-01-01" });
    const oneOut = await updateActionCycleAction(c.id, { startMonth: "2026-06" });
    expect(!oneOut.ok && oneOut.error.code).toBe("VALIDATION");

    await createScheduleAction(staff, c.id, {
      ...MANUAL,
      what: "Treinamento de primeiros socorros (EXEMPLO)",
      plannedMonths: ["2026-08", "2027-01"],
    });
    const many = await UPDATE_CYCLE(
      req(staff, "PUT", { startMonth: "2026-04" }),
      cycleP(c.id),
    );
    expect(many.status).toBe(200);
    const manyOut = await UPDATE_CYCLE(
      req(staff, "PUT", { startMonth: "2026-06" }),
      cycleP(c.id),
    );
    expect(manyOut.status).toBe(422);
    const [row] =
      await admin`select start_month::text from pcmso_action_cycles where id=${c.id}`;
    expect(row.start_month).toBe("2026-04-01");
  });

  it("alterar a ação sem enviar o responsável mantém o responsável; null explícito limpa", async () => {
    const c = await cycle();
    const action = await createScheduleAction(staff, c.id, {
      ...MANUAL,
      responsibleUserId: "staff",
    });
    expect(action.responsibleUserId).toBe("staff");
    const texts = {
      what: MANUAL.what,
      who: MANUAL.who,
      how: "Palestra presencial de 40 minutos",
      where: MANUAL.where,
      why: MANUAL.why,
      notes: "",
    };
    const kept = await updateScheduleActionAction(action.id, texts);
    if (!kept.ok) throw new Error(kept.error.message);
    expect(kept.data).toMatchObject({
      how: "Palestra presencial de 40 minutos",
      responsibleUserId: "staff",
    });
    const cleared = await updateScheduleActionAction(action.id, {
      ...texts,
      responsibleUserId: null,
    });
    if (!cleared.ok) throw new Error(cleared.error.message);
    expect(cleared.data.responsibleUserId).toBeNull();
  });

  it("isolamento: outro tenant recebe 404; cliente 403; Medicina desligada recusa", async () => {
    const c = await cycle();
    const action = await createScheduleAction(staff, c.id, MANUAL);
    await baselineActionCycle(staff, c.id, { confirm: true });
    const note = await recordScheduleEvent(staff, action.id, {
      kind: "note",
      reason: "Nota de acompanhamento (EXEMPLO)",
    });
    for (const res of [
      await SHOW_CYCLE(req(ownerB), cycleP(c.id)),
      await VIEW(req(ownerB), cycleP(c.id)),
      await PENDING(req(ownerB), cycleP(c.id)),
      await HISTORY(req(ownerB), cycleP(c.id)),
      await SHOW_ACTION(req(ownerB), actionP(action.id)),
      await RECORD(
        req(ownerB, "POST", { kind: "note", reason: "Invasão (EXEMPLO)" }),
        actionP(action.id),
      ),
      await VOID(
        req(ownerB, "POST", { reason: "Invasão de outro tenant" }),
        eventP(note.id),
      ),
      await DELETE_CYCLE(req(ownerB, "DELETE"), cycleP(c.id)),
      await LIST_CYCLES(req(ownerB), company()),
    ])
      expect(res.status).toBe(404);
    await expect(
      voidScheduleEvent(ownerB, note.id, { reason: "Invasão de outro tenant" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    (requireOfficeStaff as jest.Mock).mockRejectedValue(new ForbiddenError());
    const denied = await createActionCycleAction(I.companyA, { startMonth: "2028-03" });
    expect(!denied.ok && denied.error.code).toBe("FORBIDDEN");
    expect((await LIST_CYCLES(req(client), company())).status).toBe(403);
    expect(
      (
        await RECORD(
          req(client, "POST", { kind: "note", reason: "Cliente tentando" }),
          actionP(action.id),
        )
      ).status,
    ).toBe(403);

    await admin`update company_modules set enabled=false where org_id='org_a' and company_id=${I.companyA} and module='medicine'`;
    const off = await LIST_CYCLES(req(staff), company());
    expect([403, 404]).toContain(off.status);
    expect((await SHOW_CYCLE(req(staff), cycleP(c.id))).status).toBe(404);
  });
});
