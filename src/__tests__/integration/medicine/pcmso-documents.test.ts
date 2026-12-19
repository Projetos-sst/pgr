/**
 * PCMSO composto (NOB-151) contra Postgres efêmero, pelo fluxo real: fonte validada →
 * rascunho do plano (equipe) → decisão e aprovação pela coordenadora vinculada → prévia
 * arquivada com hash. Bloqueia sem plano aprovado; versões imutáveis (sem UPDATE/DELETE);
 * RLS exige plano aprovado; isolamento, módulo e perfil cliente. Dados fictícios.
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
  pcmsoContentHash,
  type PcmsoContent,
} from "@/shared/domains/medicine/pcmso-composition";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import { linkByInvitation as link } from "../_helpers/professional-link";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import {
  generateDocument,
  getDocument,
  listDocuments,
} from "@/shared/server/medicine/pcmso-document-core";
import { generatePcmsoDocumentAction } from "@/shared/server/actions/medicine/pcmso-documents";
import {
  GET as LIST,
  POST as GENERATE,
} from "@/app/api/v1/companies/[id]/pcmso-documents/route";
import { GET as SHOW } from "@/app/api/v1/pcmso-documents/[id]/route";
import { GET as SCHEDULE } from "@/app/api/v1/companies/[id]/pcmso-schedule/route";
import { headcountReconciliationProblems } from "@/shared/domains/medicine/pcmso-definitive";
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
const MEDICO = "aaaaaaaa-0000-4000-8000-000000000031";

const req = (ctx: TenantContext, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/pcmso-documents", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });

(enabled ? describe : describe.skip)("pcmso documents (NOB-151)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator'),('org_b','owner-b','owner')`;
    await admin`update companies set cnae='4120-4', main_activity='Construção de edifícios', risk_grade=3 where id=${I.companyA}`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status)
      values (${MEDICO}, 'org_a', 'Dra. Coordenadora Fictícia', '60001', 'physician', 'MA', '961', 'internal', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${MEDICO}, '2026-01-01', 'owner')`;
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
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  async function approvedPlan() {
    const plan = await createDraft(staff, I.companyA);
    const [item] = (await getPlan(staff, plan.id)).items;
    await decideItem(doctor, plan.id, item.id, {
      decision: "kept",
      periodicity: "Admissional, anual e demissional",
    });
    return approve(doctor, plan.id, { note: "Aprovação fictícia." });
  }

  it("sem plano aprovado, a prévia é recusada com as pendências", async () => {
    const denied = await generatePcmsoDocumentAction(I.companyA, {
      cycleStart: "2026-11-01",
    });
    expect(!denied.ok && denied.error.code).toBe("VALIDATION");
    expect(!denied.ok && denied.error.message).toMatch(/plano de exames/i);
    expect(await admin`select * from pcmso_documents`).toHaveLength(0);
  });

  it("compõe a prévia com riscos, agravos, exames e periodicidade aprovados, vigência e hash", async () => {
    const plan = await approvedPlan();
    const created = await generateDocument(staff, I.companyA, {
      cycleStart: "2026-11-01",
    });
    expect(created).toMatchObject({
      version: 1,
      status: "preview",
      cycleStart: "2026-11-01",
      cycleEnd: "2027-10-31",
      examPlanId: plan.id,
      generatedBy: "staff",
    });
    const doc = await getDocument(staff, created.id);
    const content = doc.content as PcmsoContent;
    expect(content.notice).toMatch(/PRÉVIA/);
    expect(content.coordinator).toMatchObject({
      name: "Dra. Coordenadora Fictícia",
      rqe: "961",
    });
    expect(content.examPlan).toMatchObject({
      version: 1,
      approvedBy: "Dra. Coordenadora Fictícia",
    });
    expect(content.groups).toEqual([
      expect.objectContaining({
        risks: [
          expect.objectContaining({
            possibleInjuries: "Perda auditiva induzida por ruído",
          }),
        ],
        exams: [
          expect.objectContaining({
            procedureCode: "0281",
            periodicity: "Admissional, anual e demissional",
          }),
        ],
      }),
    ]);
    // Sem critérios do coordenador (NOB-153), o exame aparece como pendente na seção própria.
    expect(content.interpretation.items).toEqual([
      expect.objectContaining({ procedureCode: "0281", status: "pending" }),
    ]);
    // Campanhas de saúde têm cadastro desde a NOB-108: seção própria (vazia), não pendência.
    expect(content.pendingSections).toEqual([]);
    expect(content.healthCampaigns.items).toEqual([]);
    // Sem relatório analítico elaborado (NOB-154), a prévia registra a pendência própria.
    expect(content.analyticalReport).toMatchObject({ status: "pending" });
    expect(doc.contentSha256).toBe(pcmsoContentHash(content));
  });

  it("v5: plano por tipo e cronograma nominal congelados na prévia (P2)", async () => {
    await admin`update employees set admission_date='2025-03-10' where id=${I.employeeA}`;
    // Efetivo reconciliável (v7): um afastado e um desligado fictícios no mesmo GES e função.
    await admin`insert into employees (org_id, company_id, ges_id, job_role_id, full_name, cpf, status) values
      ('org_a', ${I.companyA}, ${I.gesA}, ${I.jobRoleA}, 'Afastado Fictício', '00000000191', 'on_leave'),
      ('org_a', ${I.companyA}, ${I.gesA}, ${I.jobRoleA}, 'Desligado Fictício', '00000000272', 'dismissed')`;
    await approvedPlan();
    const created = await generateDocument(staff, I.companyA, {
      cycleStart: "2026-11-01",
    });
    const content = (await getDocument(staff, created.id)).content as PcmsoContent;
    // v8 (PCMSO definitivo + cronograma anual do ciclo) mantém o plano por tipo; sem ciclo
    // cadastrado, o cronograma anual é a programação derivada da v7, com aviso.
    expect(content.schemaVersion).toBe(8);
    expect(content.annualActionSchedule.source).toBe("derived");
    // v7: estrutura do tenant (unidade, GES × função, previsto × ativos) e anexos por GES, sem
    // nada do outro tenant; sem PCMSO assinado, o controle de revisões só tem a prévia.
    expect(content.establishments!.items.map((u) => u.name)).toEqual(["WU A"]);
    expect(content.headcount!.rows).toEqual([
      expect.objectContaining({
        ges: "GES A",
        jobRole: "Pedreiro",
        planned: 3,
        active: 1,
        onLeave: 1,
      }),
    ]);
    // Caracterização, cadastro e cronograma vêm do mesmo cadastro e fecham entre as seções; o
    // previsto do PGR (3) diverge do cadastro (2) e aparece sinalizado, sem ajuste.
    expect([
      content.company.activeEmployees,
      content.headcount!.total,
      content.headcount!.totalActive,
      content.headcount!.totalOnLeave,
    ]).toEqual([2, 2, 1, 1]);
    expect(headcountReconciliationProblems(content.headcount!)).toEqual([]);
    expect(content.headcount!.divergences[0]).toMatch(
      /^Efetivo previsto na estrutura do PGR: 3;/,
    );
    expect(JSON.stringify(content.headcount)).not.toMatch(
      /Afastado Fictício|00000000191/,
    );
    // Cronograma nominal: só os campos da finalidade; CPF e outros dados pessoais nunca entram.
    const allowed = [
      "clinic",
      "exam",
      "functionAndGes",
      "kind",
      "monthLabel",
      "periodicity",
      "status",
      "typeLabel",
      "worker",
    ];
    for (const row of content.schedule!.rows)
      expect(Object.keys(row).filter((key) => !allowed.includes(key))).toEqual([]);
    expect(JSON.stringify(content)).not.toMatch(/12345678901|00000000191|00000000272/);
    expect(content.gesAnnexes.items.map((a) => a.ges)).toContain("GES A");
    // Risco validado na fonte vigente: nada de inexistência nem pendência no anexo do GES A.
    expect(content.gesAnnexes.items.find((a) => a.ges === "GES A")).toMatchObject({
      riskStatus: "validated",
      noRisks: false,
    });
    expect(content.gesAnnexes.pendingGes).toEqual([]);
    expect(content.revisionHistory.items).toEqual([]);
    expect(content.recordRetention.floorMonths).toBe(240);
    expect(JSON.stringify(content)).not.toMatch(/WU B|GES B|Eletricista/);
    // O exame clínico (0295) entra por tipo, mas não na tabela de complementares do grupo.
    expect(content.groups[0].exams.map((e) => e.procedureCode)).toEqual(["0281"]);
    const periodic = content.examPlanByType.types.find((t) => t.type === "periodic")!;
    expect(periodic.procedures.map((p) => p.procedureCode)).toEqual(["0281", "0295"]);
    expect(content.schedule).toMatchObject({
      cycle: { start: "2026-11-01", end: "2027-10-31" },
      summary: { employees: 1 },
    });
    const planned = content.schedule!.rows.filter((r) => r.kind === "planned");
    expect(
      planned.map((r) => [r.exam.slice(0, 4), r.typeLabel, r.worker, r.monthLabel]),
    ).toEqual([
      // Ordem padrão do cronograma: mês previsto, depois o código do exame.
      ["0281", "Admissional", "Func A", "03/2025"],
      ["0295", "Admissional", "Func A", "03/2025"],
      ["0281", "Periódico", "Func A", "03/2026"],
      ["0295", "Periódico", "Func A", "03/2026"],
    ]);
    expect(planned[0].functionAndGes).toBe("Pedreiro · GES A");
    expect(JSON.stringify(content.schedule)).not.toContain(I.employeeA);
  });

  it("cronograma vivo: JSON e CSV só para a equipe do escritório; outro tenant 404", async () => {
    await admin`update employees set admission_date='2025-03-10' where id=${I.employeeA}`;
    const company = { params: Promise.resolve({ id: I.companyA }) };
    const url = (query: string) =>
      `http://localhost/api/v1/companies/${I.companyA}/pcmso-schedule${query}`;
    const get = (ctx: TenantContext, query = "") =>
      SCHEDULE(
        new NextRequest(url(query), {
          headers: {
            "x-dev-tenant": ctx.tenantId,
            "x-dev-user": ctx.userId,
            "x-dev-role": ctx.role,
          },
        }),
        company,
      );
    // Sem plano aprovado: cronograma vazio, sem erro.
    const empty = await get(staff);
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ plan: null, rows: [] });
    await approvedPlan();
    const json = await (await get(staff, "?type=periodic")).json();
    expect(json.plan).toMatchObject({ version: 1 });
    expect(json.rows.map((r: { procedureCode: string }) => r.procedureCode)).toEqual([
      "0281",
      "0295",
    ]);
    // Ordenação por tipo: as linhas com tipo seguem a ordem do enum (admissional primeiro).
    const sorted = await (await get(staff, "?sort=type")).json();
    const sortedTypes = sorted.rows
      .filter((r: { kind: string }) => r.kind !== "warning")
      .map((r: { examTypes: string[] }) => r.examTypes[0]);
    expect(sortedTypes[0]).toBe("admissional");
    const all = await (await get(staff)).json();
    expect(sorted.rows).toHaveLength(all.rows.length);
    const csv = await get(staff, "?format=csv&month=2026-03");
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toMatch(/^text\/csv/);
    expect(csv.headers.get("content-disposition")).toMatch(
      /attachment; filename="cronograma-pcmso-/,
    );
    const lines = (await csv.text())
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    expect(lines[0]).toBe(
      "Função + GES;Exame;Tipo;Periodicidade;Trabalhador;Mês previsto;Clínica/local;Situação",
    );
    expect(lines.slice(1).map((l) => l.split(";")[4])).toEqual(["Func A", "Func A"]);
    expect((await get({ ...owner, role: "client" }, "?format=csv")).status).toBe(403);
    expect((await get(ownerB, "?format=csv")).status).toBe(404);
  });

  it("cronograma: complementar conta do último do MESMO procedimento; retorno não o renova", async () => {
    await admin`update employees set admission_date='2023-03-10' where id=${I.employeeA}`;
    const exam = (type: string, date: string) =>
      admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
        values ('org_a', ${I.employeeA}, ${I.companyA}, 'registered', ${type}, ${date}, 'fit') returning id`;
    const [periodic2024] = await exam("periodic", "2024-05-10");
    await admin`insert into health_exam_procedures (org_id, company_id, health_exam_id, procedure_code, performed_at, result_status, created_by)
      values ('org_a', ${I.companyA}, ${periodic2024.id}, '0281', '2024-05-10', 'pending', 'staff')`;
    // Retorno ao trabalho em 2026 só com o exame clínico: renova o 0295, não a audiometria.
    await exam("return_to_work", "2026-06-01");
    await approvedPlan();
    const res = await SCHEDULE(
      new NextRequest(
        `http://localhost/api/v1/companies/${I.companyA}/pcmso-schedule?type=periodic`,
        {
          headers: {
            "x-dev-tenant": staff.tenantId,
            "x-dev-user": staff.userId,
            "x-dev-role": staff.role,
          },
        },
      ),
      { params: Promise.resolve({ id: I.companyA }) },
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()).rows as {
      procedureCode: string;
      dueOn: string;
      status: string;
    }[];
    const first = (code: string) => rows.find((r) => r.procedureCode === code);
    expect(first("0281")).toMatchObject({ dueOn: "2025-05-10", status: "overdue" });
    expect(first("0295")).toMatchObject({ dueOn: "2027-06-01" });
  });

  it("versões arquivadas são imutáveis e numeradas; RLS exige plano aprovado", async () => {
    const plan = await approvedPlan();
    const v1 = await generateDocument(staff, I.companyA, { cycleStart: "2026-11-01" });
    const v2 = await generateDocument(staff, I.companyA, { cycleStart: "2026-12-01" });
    expect(v2.version).toBe(2);
    expect((await listDocuments(staff, I.companyA)).map((d) => d.version)).toEqual([
      2, 1,
    ]);
    const asStaff = (fn: (tx: postgres.TransactionSql) => Promise<unknown>) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
        return fn(tx);
      });
    await expect(
      asStaff(
        (tx) => tx`update pcmso_documents set cycle_end='2030-01-01' where id=${v1.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asStaff((tx) => tx`delete from pcmso_documents where id=${v1.id}`),
    ).rejects.toMatchObject({ code: "42501" });
    // Plano não aprovado não origina versão, nem por SQL direto.
    await admin`insert into medical_exam_plans (org_id, company_id, version, status, based_on, rules_version, catalog_version, prepared_by) values ('org_a', ${I.companyA}, 9, 'draft', '{}', 'r', 'c', 'staff')`;
    const [draft] = await admin`select id from medical_exam_plans where version=9`;
    await expect(
      asStaff(
        (tx) =>
          tx`insert into pcmso_documents (org_id, company_id, version, cycle_start, cycle_end, exam_plan_id, content, content_sha256, generated_by)
            values ('org_a', ${I.companyA}, 99, '2026-01-01', '2026-12-31', ${draft.id}, '{}', ${"a".repeat(64)}, 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Prévia sem o resumo da base de riscos do banco (NOB-166) é recusada pela RLS.
    await expect(
      asStaff(
        (tx) =>
          tx`insert into pcmso_documents (org_id, company_id, version, cycle_start, cycle_end, exam_plan_id, content, content_sha256, risk_basis_digest, generated_by)
            values ('org_a', ${I.companyA}, 97, '2026-01-01', '2026-12-31', ${plan.id}, '{}', ${"a".repeat(64)}, ${"f".repeat(64)}, 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Status diferente de prévia é barrado pelo CHECK (não há emissão oficial sem assinatura).
    await expect(
      asStaff(
        (tx) =>
          tx`insert into pcmso_documents (org_id, company_id, version, status, cycle_start, cycle_end, exam_plan_id, content, content_sha256, risk_basis_digest, generated_by)
            values ('org_a', ${I.companyA}, 98, 'issued', '2026-01-01', '2026-12-31', ${plan.id}, '{}', ${"a".repeat(64)},
              public.medical_risk_basis_digest('org_a', ${I.companyA}::uuid), 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("data-base inválida, isolamento e módulo", async () => {
    await approvedPlan();
    const invalid = await generatePcmsoDocumentAction(I.companyA, {
      cycleStart: "01/11/2026",
    });
    expect(!invalid.ok && invalid.error.code).toBe("VALIDATION");
    const created = await generateDocument(staff, I.companyA, {
      cycleStart: "2026-11-01",
    });
    await expect(getDocument(ownerB, created.id)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await admin`update company_modules set enabled=false where company_id=${I.companyA} and module='medicine'`;
    await expect(listDocuments(staff, I.companyA)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("REST: gerar (201), listar, detalhar e papéis", async () => {
    await approvedPlan();
    const company = { params: Promise.resolve({ id: I.companyA }) };
    const created = await GENERATE(
      req(staff, "POST", { cycleStart: "2026-11-01" }),
      company,
    );
    expect(created.status).toBe(201);
    const { id } = await created.json();
    expect((await LIST(req(staff), company)).status).toBe(200);
    expect((await LIST(req({ ...owner, role: "client" }), company)).status).toBe(403);
    expect((await SHOW(req(staff), { params: Promise.resolve({ id }) })).status).toBe(
      200,
    );
    expect((await SHOW(req(ownerB), { params: Promise.resolve({ id }) })).status).toBe(
      404,
    );
  });
});
