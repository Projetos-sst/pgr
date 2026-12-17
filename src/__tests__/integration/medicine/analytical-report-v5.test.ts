/**
 * Relatório analítico definitivo (NOB-110, F4; NR-7 7.6.2) contra Postgres efêmero. Começa pela
 * REPRODUÇÃO dos defeitos do conteúdo v4 (desenho F4, §0):
 * 1. complementar de exame anulado ainda contava nas alíneas b e c;
 * 2. complementares avulsos (#200) ficavam de fora da alínea b;
 * 3. o código 0295 (exame clínico) registrado como complementar entrava na alínea b;
 * 4. coordenador com escopo de acesso restrito gerava o relatório sem aviso (recortes parciais).
 * Dados 100% fictícios.
 */
import type postgres from "postgres";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));
jest.mock("@/shared/dates", () => ({
  ...jest.requireActual("@/shared/dates"),
  todayInSaoPaulo: () => "2026-11-02",
}));
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { annulHealthExam } from "@/shared/db/repositories/health-exams";
import { linkByInvitation as link } from "../_helpers/professional-link";
import { NextRequest } from "next/server";
import {
  generateReport,
  getReport,
  getReportView,
  reviseReport,
} from "@/shared/server/medicine/analytical-report-core";
import { renderAnalyticalReportPdf } from "@/shared/server/medicine/analytical-report-pdf-core";
import { registerReportEvent } from "@/shared/server/medicine/analytical-report-presentation-core";
import { getLatestFinalizedAnalyticalReport } from "@/shared/db/repositories/pcmso-analytical-reports";
import {
  getAnalyticalReportViewAction,
  reviseAnalyticalReportAction,
} from "@/shared/server/actions/medicine/analytical-reports";
import { analyticalReportHash } from "@/shared/domains/medicine/analytical-report";
import type { AnalyticalReportV5Content } from "@/shared/domains/medicine/analytical-report-v5";
import type { AnalyticalReportV6Content } from "@/shared/domains/medicine/analytical-report-v6";
import type { AnalyticalReportV7Content } from "@/shared/domains/medicine/analytical-report-v7";
import {
  baselineActionCycle,
  createActionCycle,
  createScheduleAction,
  recordScheduleEvent,
} from "@/shared/server/medicine/pcmso-action-schedule-core";
import { GET as SHOW } from "@/app/api/v1/analytical-reports/[id]/route";
import { GET as VIEW } from "@/app/api/v1/analytical-reports/[id]/view/route";
import { GET as PDF } from "@/app/api/v1/analytical-reports/[id]/pdf/route";
import { POST as REVISE } from "@/app/api/v1/analytical-reports/[id]/revisions/route";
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
const MEDICO = "aaaaaaaa-0000-4000-8000-000000000f41";
const EMPLOYEE_2 = "cccccccc-0000-4000-8000-000000000f42";
const WORK_UNIT_2 = "cccccccc-0000-4000-8000-000000000f43";
const GES_2 = "cccccccc-0000-4000-8000-000000000f44";
const FIRST = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
const REASON = "Anulação fictícia para o teste do relatório.";
const REVISION = "Exame registrado depois da versão anterior (fictício).";

const req = (ctx: TenantContext, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api", {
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

type ArchivedB = {
  items: {
    b: {
      total: number;
      byProcedure: { procedureCode: string; count: number }[];
    };
  };
};

(enabled ? describe : describe.skip)("analytical report v5 (NOB-110, F4)", () => {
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator')`;
    await admin`update companies set risk_grade=3 where id=${I.companyA}`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status)
      values (${MEDICO}, 'org_a', 'Dra. Coordenadora Fictícia', '64001', 'physician', 'MA', '964', 'internal', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${MEDICO}, '2025-01-01', 'owner')`;
    await admin`insert into employees (id, org_id, company_id, full_name, cpf, admission_date) values (${EMPLOYEE_2}, 'org_a', ${I.companyA}, 'Func Dois', '11122233344', '2024-01-10')`;
    await admin`update employees set admission_date='2024-01-10' where id=${I.employeeA}`;
    await link(owner, MEDICO, { userId: "doctor", reason: "Coordenadora fictícia." });
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  const exam = async (employee: string, date: string) => {
    const [row] =
      await admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
        values ('org_a', ${employee}, ${I.companyA}, 'registered', 'periodic', ${date}, 'fit') returning id`;
    return row.id as string;
  };
  const procedure = (examId: string, code: string, date: string) =>
    admin`insert into health_exam_procedures (org_id, company_id, health_exam_id, procedure_code, performed_at, result_status, result_interpretation, created_by)
      values ('org_a', ${I.companyA}, ${examId}, ${code}, ${date}, 'available', 'normal', 'staff')`;
  const archivedB = async () => {
    const created = await generateReport(doctor, I.companyA, FIRST);
    return ((await getReport(staff, created.id)).content as ArchivedB).items.b;
  };

  describe("reprodução dos defeitos do conteúdo v4", () => {
    it("defeito 1: complementar de exame anulado não conta na alínea b", async () => {
      const active = await exam(I.employeeA, "2026-03-10");
      await procedure(active, "0281", "2026-03-08");
      const annulled = await exam(EMPLOYEE_2, "2026-04-10");
      await procedure(annulled, "0281", "2026-04-08");
      await procedure(annulled, "0693", "2026-04-08");
      await annulHealthExam(staff, annulled, REASON);
      const b = await archivedB();
      expect(b.byProcedure.map((p) => [p.procedureCode, p.count])).toEqual([["0281", 1]]);
      expect(b.total).toBe(1);
    });

    it("defeito 2: complementar avulso (#200) conta na alínea b", async () => {
      await admin`insert into standalone_complementary_procedures (org_id, company_id, employee_id, procedure_code, performed_at, created_by, updated_by)
        values ('org_a', ${I.companyA}, ${I.employeeA}, '0281', '2026-05-02', 'staff', 'staff')`;
      const b = await archivedB();
      expect(b.byProcedure.map((p) => [p.procedureCode, p.count])).toEqual([["0281", 1]]);
      expect(b.total).toBe(1);
    });

    it("defeito 3: o código 0295 (exame clínico) não conta como complementar", async () => {
      const id = await exam(I.employeeA, "2026-03-10");
      await procedure(id, "0295", "2026-03-10");
      await procedure(id, "0281", "2026-03-08");
      const b = await archivedB();
      expect(b.byProcedure.map((p) => p.procedureCode)).not.toContain("0295");
      expect(b.total).toBe(1);
    });

    it("defeito 4: coordenador com escopo restrito a uma unidade não gera relatório parcial sem aviso", async () => {
      // Segunda unidade da empresa, com GES, trabalhador e exame: fora do escopo da coordenadora.
      await admin`insert into work_units (id, org_id, company_id, name, description) values (${WORK_UNIT_2}, 'org_a', ${I.companyA}, 'WU A-2', 'desc')`;
      await admin`insert into ges (id, org_id, company_id, work_unit_id, name) values (${GES_2}, 'org_a', ${I.companyA}, ${WORK_UNIT_2}, 'GES A-2')`;
      await admin`update employees set ges_id=${GES_2} where id=${EMPLOYEE_2}`;
      await exam(EMPLOYEE_2, "2026-04-10");
      await admin`insert into member_access_scopes (org_id, user_id, company_id, work_unit_id, area, granted_by)
        values ('org_a', 'doctor', ${I.companyA}, ${I.workUnitA}, 'health', 'owner')`;
      // A RLS esconde da coordenadora o GES da outra unidade: um recorte por GES sairia parcial.
      const visibleGes = await runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'doctor', true)`;
        return tx`select id from ges where company_id = ${I.companyA}`;
      });
      expect(visibleGes.map((g) => g.id)).toEqual([I.gesA]);
      await expect(generateReport(doctor, I.companyA, FIRST)).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/acesso está restrito/),
      });
    });
  });
  describe("regras de contagem v5", () => {
    it("aceite de aproveitamento (NR-7 7.5.17) não conta como nova realização na alínea b", async () => {
      const periodic = await exam(I.employeeA, "2026-01-10");
      await procedure(periodic, "0281", "2026-01-08");
      const [source] =
        await admin`select id from health_exam_procedures where health_exam_id = ${periodic}`;
      const [admissional] =
        await admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
          values ('org_a', ${EMPLOYEE_2}, ${I.companyA}, 'registered', 'admissional', '2026-02-20', 'fit') returning id`;
      await admin`insert into aso_procedure_reuses (org_id, company_id, health_exam_id, action, source_procedure_id, procedure_code, justification, author_medico_id, recorded_by)
        values ('org_a', ${I.companyA}, ${admissional.id}, 'accepted', ${source.id}, '0281', 'Aproveitamento fictício (NR-7 7.5.17).', ${MEDICO}, 'doctor')`;
      const b = await archivedB();
      // Um só 0281: o aproveitado conta uma vez, na data e no exame de origem.
      expect(b.byProcedure.map((p) => [p.procedureCode, p.count])).toEqual([["0281", 1]]);
      expect(b.total).toBe(1);
    });
  });
  describe("visualização, retificação, PDF e acesso", () => {
    const originalGotenberg = process.env.GOTENBERG_URL;
    beforeEach(() => {
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      process.env.GOTENBERG_URL = originalGotenberg;
    });

    async function seedPeriod() {
      const a = await exam(I.employeeA, "2026-03-10");
      await procedure(a, "0281", "2026-03-08");
      const b = await exam(EMPLOYEE_2, "2026-04-10");
      await procedure(b, "0281", "2026-04-08");
      return { a, b };
    }

    it("conteúdo v5 só agregado: sem id, nome ou CPF; efetivo com divergência sinalizada", async () => {
      const { a, b } = await seedPeriod();
      const created = await generateReport(doctor, I.companyA, FIRST);
      const raw = await getReport(staff, created.id);
      const content = raw.content as AnalyticalReportV6Content;
      // v6 (F5b) = v5 + anexo do cronograma; sem ciclo cadastrado, só a situação. v7 (§13) acrescenta
      // a inscrição e os termos de transferência do período.
      expect(content.schemaVersion).toBe(7);
      expect(content.schedule).toMatchObject({ status: "not_registered" });
      const text = JSON.stringify(content);
      for (const secret of [
        I.employeeA,
        EMPLOYEE_2,
        a,
        b,
        MEDICO,
        I.gesA,
        I.jobRoleA,
        I.workUnitA,
        "Func Dois",
        "11122233344",
      ])
        expect(text).not.toContain(secret);
      // Nenhum UUID no conteúdo (o único id permitido é o de relatório na comparação/retificação).
      expect(
        text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [],
      ).toEqual([]);
      // Estrutura do PGR prevê 3 no GES × função; o cadastro tem 2: divergência mostrada, sem ajuste.
      expect(content.workforce.divergences.join(" ")).toMatch(
        /Efetivo previsto na estrutura do PGR: 3; empregados no cadastro de trabalhadores: 2/,
      );
      expect(raw.archiveNotice).toMatch(/Arquivo original/);
      expect(raw.contentSha256).toBe(analyticalReportHash(raw.content));
    });

    it("v7 (§13, resíduos 9 e 12): CAEPF da empresa e termo de transferência do período, só data e situação", async () => {
      await seedPeriod();
      const OLD_MEDICO = "aaaaaaaa-0000-4000-8000-000000000f45";
      // Troca de coordenador no período: a anterior até 28/02/2026, a atual desde 01/03/2026.
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status)
        values (${OLD_MEDICO}, 'org_a', 'Dr. Anterior Fictício', '64002', 'physician', 'MA', '965', 'internal', 'active')`;
      const [current] =
        await admin`update pcmso_coordinator_assignments set starts_on = '2026-03-01' where company_id = ${I.companyA} and medico_id = ${MEDICO} returning id`;
      const [old] =
        await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, ends_on, end_reason, created_by)
          values ('org_a', ${I.companyA}, ${OLD_MEDICO}, '2025-01-01', '2026-02-28', 'Troca fictícia.', 'owner') returning id`;
      await admin`insert into medical_record_custody_transfers (org_id, company_id, from_assignment_id, to_assignment_id, transfer_on, inventory_counts, inventory_sha256, physical_archive_note, opened_by)
        values ('org_a', ${I.companyA}, ${old.id}, ${current.id}, '2026-03-01', '{"employees": 2, "exams": 2}', ${"e".repeat(64)}, 'Arquivo fictício da clínica.', 'owner')`;
      await admin`update companies set cnpj = null, registration_type = 'caepf', caepf = '12345678901234', employer_cpf = '52998224725' where id = ${I.companyA}`;
      const created = await generateReport(doctor, I.companyA, {
        ...FIRST,
        transferredRecords: { status: "received" },
      });
      const raw = await getReport(staff, created.id);
      const content = raw.content as AnalyticalReportV7Content;
      expect(content.schemaVersion).toBe(7);
      expect(content.registration).toEqual({
        type: "caepf",
        label: "CAEPF",
        number: "12345678901234",
      });
      expect(content.custodyTransfers).toMatchObject({
        status: "included",
        reference: "NR-7 7.6.1.2",
        items: [
          {
            transferOn: "2026-03-01",
            status: "pending_acceptance",
            statusLabel: "Aguardando o aceite do sucessor",
          },
        ],
      });
      // Só data e situação: nem partes, nem acervo, nem contagem, nem id do termo.
      const text = JSON.stringify(content.custodyTransfers);
      for (const secret of [
        "Fictício",
        "Arquivo fictício",
        old.id,
        current.id,
        "employees",
      ])
        expect(text).not.toContain(secret);
      expect(raw.contentSha256).toBe(analyticalReportHash(raw.content));
      // A mesma visualização protegida na tela e no REST.
      const viewed = await getReportView(staff, created.id);
      expect(
        (viewed.content as AnalyticalReportV7Content).custodyTransfers.items,
      ).toHaveLength(1);
    });

    it("v6 (F5b): anexo programado × realizado do ciclo que cruza o período, recortado e só agregado", async () => {
      const { a, b } = await seedPeriod();
      const cycle = await createActionCycle(staff, I.companyA, { startMonth: "2026-03" });
      const action = await createScheduleAction(staff, cycle.id, {
        category: "educational",
        sourceKind: "manual",
        what: "Palestra sobre ergonomia (EXEMPLO)",
        who: "Técnica de segurança fictícia",
        how: "Palestra presencial de 30 minutos",
        where: "Refeitório da unidade fictícia",
        why: "Ação educativa (texto fictício).",
        plannedMonths: ["2026-05", "2026-12"],
      });
      await baselineActionCycle(staff, cycle.id, { confirm: true });
      await recordScheduleEvent(staff, action.id, {
        kind: "rescheduled",
        slotMonth: "2026-05",
        toMonth: "2026-06",
        reason: "Palestrante indisponível (EXEMPLO)",
      });
      await recordScheduleEvent(staff, action.id, {
        kind: "performed",
        slotMonth: "2026-05",
        performedOn: "2026-06-18",
        evidenceReference: "Lista de presença EXEMPLO nº 3",
      });
      // A visão só enxerga o que estava registrado no fim do período (31/10/2026): os registros
      // acima são de "agora" (depois dele) e ficariam de fora. Deslocados para junho, na mesma ordem,
      // como se feitos na época (só o owner consegue; o app_runtime não altera eventos).
      await admin`update pcmso_schedule_events set recorded_at = recorded_at - (now() - timestamptz '2026-06-20 12:00:00+00') where cycle_id = ${cycle.id}`;
      const created = await generateReport(doctor, I.companyA, FIRST);
      const content = (await getReport(staff, created.id))
        .content as AnalyticalReportV6Content;
      expect(content.schemaVersion).toBe(7);
      const sc = content.schedule;
      if (sc.status !== "included") throw new Error(`anexo: ${sc.status}`);
      expect(sc.referenceDate).toBe("2026-10-31");
      expect(sc.cycles).toHaveLength(1);
      const [cy] = sc.cycles;
      // Ciclo 03/2026 a 02/2027 recortado ao período (até 10/2026).
      expect(cy.months.map((m) => m.label)).toEqual([
        "03/26",
        "04/26",
        "05/26",
        "06/26",
        "07/26",
        "08/26",
        "09/26",
        "10/26",
      ]);
      const row = cy.rows.find((r) => r.what === "Palestra sobre ergonomia (EXEMPLO)")!;
      expect(row.reschedules).toEqual([
        { from: "05/26", to: "06/26", reason: "Palestrante indisponível (EXEMPLO)" },
      ]);
      const i1 = cy.indicators.find((i) => i.key === "I1")!;
      expect([i1.numerator, i1.denominator]).toEqual([1, 1]);
      expect(i1.text).toMatch(/^100,0 % \(1 ÷ 1, sobre /);
      const text = JSON.stringify(sc);
      for (const secret of [
        I.employeeA,
        EMPLOYEE_2,
        a,
        b,
        "Func A",
        "Func Dois",
        "12345678901",
      ])
        expect(text).not.toContain(secret);
      expect(text).not.toContain("Lista de presença EXEMPLO");
      expect(
        text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [],
      ).toEqual([]);
    });

    it("visualização protegida de uma versão v3 arquivada: hash e arquivo intactos", async () => {
      const v3 = {
        schemaVersion: 3,
        period: { start: "2024-11-01", end: "2025-10-31" },
        items: {
          c: {
            status: "partial",
            altered: "*",
            normal: 9,
            withoutInterpretation: 0,
            resultPending: 0,
            byProcedure: [
              {
                procedureCode: "0281",
                description: "Audiometria",
                performed: 10,
                altered: "<3",
                normal: "*",
                withoutInterpretation: 0,
                resultPending: 0,
              },
            ],
          },
        },
      };
      const hash = analyticalReportHash(v3);
      const [row] =
        await admin`insert into pcmso_analytical_reports (org_id, company_id, version, period_start, period_end, content, content_sha256, authored_by_medico_id, generated_by)
          values ('org_a', ${I.companyA}, 1, '2024-11-01', '2025-10-31', ${admin.json(v3)}, ${hash}, ${MEDICO}, 'doctor') returning id, schema_version`;
      expect(row.schema_version).toBe(3);
      const view = await getReportView(staff, row.id);
      expect(view.legacyNotice).toMatch(/v3/);
      expect((view.content as typeof v3).items.c).toMatchObject({
        normal: "*",
        altered: "*",
      });
      // D8, padrão conservador da revisão F4 (achado 5): o original v2/v3 (proteção anterior à C-06)
      // só vai à conta do coordenador; a equipe usa a visualização protegida.
      await expect(getReport(staff, row.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect((await SHOW(req(staff), params(row.id))).status).toBe(403);
      const original = await getReport(doctor, row.id);
      expect(original.content).toEqual(v3);
      expect(original.contentSha256).toBe(hash);
      const action = await getAnalyticalReportViewAction(row.id);
      expect(action.ok).toBe(true);
    });

    it("retificação: só da versão mais recente, mesmo período, com motivo; trigger confere", async () => {
      await seedPeriod();
      const first = await generateReport(doctor, I.companyA, FIRST);
      // Motivo curto: Zod no core (VALIDATION/422 pela Server Action e pela REST).
      await expect(
        reviseReport(doctor, first.id, { revisionReason: "curto" }),
      ).rejects.toThrow(/mínimo de 10 caracteres/);
      await expect(
        reviseReport(staff, first.id, { revisionReason: REVISION }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      const second = await reviseReport(doctor, first.id, { revisionReason: REVISION });
      expect(second).toMatchObject({
        version: 2,
        periodStart: FIRST.periodStart,
        periodEnd: FIRST.periodEnd,
        supersedesReportId: first.id,
        revisionReason: REVISION,
        schemaVersion: 7,
      });
      const content = (await getReport(staff, second.id))
        .content as AnalyticalReportV5Content;
      expect(content.revision).toMatchObject({ supersedesVersion: 1, reason: REVISION });
      // A substituída não é mais a mais recente.
      await expect(
        reviseReport(doctor, first.id, { revisionReason: REVISION }),
      ).rejects.toMatchObject({
        code: "VALIDATION",
      });
      const view = await getReportView(staff, first.id);
      expect(view.supersededBy).toEqual({ id: second.id, version: 2 });
      expect(view.isLatest).toBe(false);
      // Backstop no banco: retificação de período diferente é recusada pelo trigger (23514).
      await expect(
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'doctor', true)`;
          return tx`insert into pcmso_analytical_reports (org_id, company_id, version, period_start, period_end, supersedes_report_id, revision_reason, content, content_sha256, authored_by_medico_id, generated_by)
            values ('org_a', ${I.companyA}, 3, '2025-11-02', '2026-10-31', ${second.id}, ${REVISION}, '{}', ${"b".repeat(64)}, ${MEDICO}, 'doctor')`;
        }),
      ).rejects.toMatchObject({ code: "23514" });
      // REST: 201 na retificação da mais recente; Server Action com auditoria.
      const res = await REVISE(
        req(doctor, "POST", { revisionReason: REVISION }),
        params(second.id),
      );
      expect(res.status).toBe(201);
      const third = await res.json();
      (requireOfficeStaff as jest.Mock).mockResolvedValue(doctor);
      const viaAction = await reviseAnalyticalReportAction(I.companyA, third.id, {
        revisionReason: REVISION,
      });
      expect(viaAction).toMatchObject({ ok: true, data: { version: 4 } });
    });

    // O PDF real exige o Gotenberg no ar (como `pdf/gotenberg-e2e.test.ts`): roda localmente
    // (`itest-wt.sh` exporta GOTENBERG_URL) e fica de fora no job de integração do CI, que não
    // sobe o conversor. O 503 e o 422 abaixo não dependem dele e rodam sempre.
    (originalGotenberg ? it : it.skip)(
      "PDF: gera da visualização protegida (Gotenberg real)",
      async () => {
        await seedPeriod();
        const created = await generateReport(doctor, I.companyA, FIRST);
        const { pdf, fileName } = await renderAnalyticalReportPdf(staff, created.id);
        expect(fileName).toBe("relatorio-analitico-v1.pdf");
        expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
        const ok = await PDF(req(staff), params(created.id));
        expect(ok.status).toBe(200);
        expect(ok.headers.get("content-type")).toBe("application/pdf");
      },
    );

    it("PDF: Gotenberg fora 503; hash divergente 422", async () => {
      await seedPeriod();
      const created = await generateReport(doctor, I.companyA, FIRST);
      process.env.GOTENBERG_URL = "http://127.0.0.1:9";
      expect((await PDF(req(staff), params(created.id))).status).toBe(503);
      process.env.GOTENBERG_URL = originalGotenberg;
      // Conteúdo adulterado por fora (owner do banco): o PDF não sai.
      await admin`update pcmso_analytical_reports set content = jsonb_set(content, '{generatedOn}', '"2000-01-01"') where id = ${created.id}`;
      await expect(renderAnalyticalReportPdf(staff, created.id)).rejects.toMatchObject({
        code: "VALIDATION",
      });
      expect((await PDF(req(staff), params(created.id))).status).toBe(422);
    });

    it("retificação mantém o recorte da versão substituída e só o coordenador vê o formulário", async () => {
      await seedPeriod();
      const first = await generateReport(doctor, I.companyA, {
        ...FIRST,
        dimension: "job_role",
      });
      // Revisão F4, achado 4: a tela só oferece a retificação a quem pode executá-la.
      expect((await getReportView(staff, first.id)).canRevise).toBe(false);
      expect((await getReportView(doctor, first.id)).canRevise).toBe(true);
      // Achado 2: outro recorte no corpo é ignorado; vale o da versão substituída.
      const second = await reviseReport(doctor, first.id, {
        revisionReason: REVISION,
        dimension: "ges",
      });
      const content = (await getReport(doctor, second.id))
        .content as AnalyticalReportV5Content;
      expect(content.dimension.key).toBe("job_role");
      // A substituída não é mais retificável, nem pelo coordenador.
      expect((await getReportView(doctor, first.id)).canRevise).toBe(false);
    });

    it("versão finalizada e depois retificada deixa de ser citada e de servir de anterior", async () => {
      await seedPeriod();
      const first = await generateReport(doctor, I.companyA, FIRST);
      await registerReportEvent(doctor, first.id, { kind: "finalized" });
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toMatchObject({
        id: first.id,
      });
      // Revisão F4, achado 3: a correção vale; a v1 finalizada não é mais citada pelo PCMSO.
      const second = await reviseReport(doctor, first.id, { revisionReason: REVISION });
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toBeNull();
      await registerReportEvent(doctor, second.id, { kind: "finalized" });
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toMatchObject({
        id: second.id,
      });
    });

    it("cliente não lê nada: original, visualização, PDF nem retificação", async () => {
      await seedPeriod();
      const created = await generateReport(doctor, I.companyA, FIRST);
      const client: TenantContext = { ...owner, userId: "owner", role: "client" };
      for (const res of [
        await SHOW(req(client), params(created.id)),
        await VIEW(req(client), params(created.id)),
        await PDF(req(client), params(created.id)),
        await REVISE(
          req(client, "POST", { revisionReason: REVISION }),
          params(created.id),
        ),
      ])
        expect(res.status).toBe(403);
      expect((await VIEW(req(staff), params(created.id))).status).toBe(200);
    });
  });
});
