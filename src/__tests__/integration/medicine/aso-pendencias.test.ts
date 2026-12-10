/**
 * NOB-110 contra Postgres efêmero: ASO pendente por complementar previsto no plano aprovado
 * (questionário 2026, P3), resultado pendente, aproveitamento do admissional na mesma empresa
 * (NR-7 7.5.17), dispensa fundamentada só por médico (servidor + RLS), revogação, exame clínico
 * remoto/sem modalidade e o PDF da prévia arquivada (Gotenberg simulado). Dados fictícios.
 */
import { createHash } from "node:crypto";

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
jest.mock("@/shared/integrations/pdf/gotenberg", () => ({
  htmlToPdf: jest.fn(),
}));
jest.mock("@/shared/integrations/storage/company-logo-storage", () => ({
  downloadCompanyLogo: jest.fn(),
}));
jest.mock("@/shared/integrations/storage/documents-storage", () => {
  const actual = jest.requireActual("@/shared/integrations/storage/documents-storage");
  return {
    signedAsoPath: actual.signedAsoPath,
    SIGNED_DOWNLOAD_URL_TTL_SECONDS: actual.SIGNED_DOWNLOAD_URL_TTL_SECONDS,
    putSignedAsoObject: jest.fn(),
    removeDocumentObject: jest.fn(),
    getSignedDownloadUrl: jest.fn(),
  };
});
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { asoContentHash, type AsoContent } from "@/shared/domains/medicine/aso";
import { deleteEmployee } from "@/shared/db/repositories/employees";
import {
  createHealthExam,
  deleteHealthExam,
  updateHealthExam,
} from "@/shared/db/repositories/health-exams";
import { downloadCompanyLogo } from "@/shared/integrations/storage/company-logo-storage";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import {
  addProcedure,
  confirmExaminerConclusion,
  generateDocument,
  getAsoReadiness,
  getDocument,
  listProcedureWaivers,
  recordProcedureWaiver,
  revokeProcedureWaiver,
} from "@/shared/server/medicine/aso-core";
import {
  listSignedAsos,
  registerSignedAso,
} from "@/shared/server/medicine/aso-signed-core";
import { recordProcedureWaiverAction } from "@/shared/server/actions/medicine/aso";
import { PUT as SET_RESULT_STATUS } from "@/app/api/v1/health-exams/[id]/procedures/[procedureId]/route";
import {
  GET as LIST_WAIVERS,
  POST as RECORD_WAIVER,
} from "@/app/api/v1/health-exams/[id]/procedure-waivers/route";
import { POST as REVOKE_WAIVER } from "@/app/api/v1/health-exams/[id]/procedure-waivers/[waiverId]/revoke/route";
import { GET as PREVIEW_PDF } from "@/app/api/v1/health-exams/[id]/aso-documents/[docId]/pdf/route";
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
const examiner: TenantContext = { ...owner, userId: "examiner", role: "collaborator" };
const psy: TenantContext = { ...owner, userId: "psy", role: "collaborator" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000141";
const EXAMINER = "aaaaaaaa-0000-4000-8000-000000000142";
const PSYCHOLOGIST = "aaaaaaaa-0000-4000-8000-000000000143";
const COMPANY_C = "cccccccc-0000-4000-8000-000000000144";
const WAIVER_TEXT =
  "Exame não exigido nesta ocasião (NR-7 7.5.15), avaliado pelo médico.";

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

(enabled ? describe : describe.skip)("ASO pendente e documento (NOB-110)", () => {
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
    (htmlToPdf as jest.Mock).mockResolvedValue(Buffer.from("%PDF-1.7 fictício"));
    (downloadCompanyLogo as jest.Mock).mockResolvedValue(null);
    await seedPgrBase(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('examiner','e@example.test'),('psy','p@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator'),('org_a','examiner','collaborator'),('org_a','psy','collaborator'),('org_b','owner-b','owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '61001', 'physician', 'MA', '961', 'internal', 'active'),
      (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '61002', 'physician', 'MA', '777', 'external', 'active'),
      (${PSYCHOLOGIST}, 'org_a', 'Psicóloga Fictícia', '61003', 'psychologist', 'MA', null, 'external', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_C}, 'org_a', '33444555000166', 'C Fictícia Ltda')`;
    await admin`insert into company_modules (org_id, company_id, module, enabled) values ('org_a', ${COMPANY_C}, 'medicine', true)`;
    await admin`update risks set noxious_agent_code='02.01.001' where id=${I.riskA}`;
    const source = await registerMedicalRiskSource(owner, I.companyA, {
      kind: "internal",
      pgrId: I.pgrA,
    });
    await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
    await link(owner, COORDINATOR, {
      userId: "doctor",
      reason: "Coordenadora fictícia.",
    });
    await link(owner, EXAMINER, { userId: "examiner", reason: "Examinador fictício." });
    await link(owner, PSYCHOLOGIST, { userId: "psy", reason: "Psicóloga fictícia." });
    // Plano aprovado: audiometria (0281) prevista para o GES/função do funcionário A.
    const plan = await createDraft(staff, I.companyA);
    const [item] = (await getPlan(staff, plan.id)).items;
    await decideItem(doctor, plan.id, item.id, {
      decision: "kept",
      periodicity: "Admissional, anual e demissional",
    });
    await approve(doctor, plan.id, { note: "Aprovação fictícia." });
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  const newExam = (overrides: Record<string, unknown> = {}) =>
    createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
      ...overrides,
    } as Parameters<typeof createHealthExam>[1]);

  const blocking = async (examId: string) =>
    (await getAsoReadiness(staff, examId)).items
      .filter((i) => i.severity === "blocking")
      .map((i) => i.code);

  const waive = (ctx: TenantContext, examId: string) =>
    recordProcedureWaiver(ctx, examId, {
      code: "0281",
      reasonCategory: "not_required_on_occasion",
      justification: WAIVER_TEXT,
    });

  it("complementar previsto não realizado bloqueia a prévia e a confirmação do examinador; realizado libera", async () => {
    const exam = await newExam({ aptitude: "fit_with_restrictions" });
    expect(await blocking(exam.id)).toEqual(
      expect.arrayContaining(["planned_not_done_0281"]),
    );
    const readiness = await getAsoReadiness(staff, exam.id);
    expect(readiness.planned).toEqual([
      expect.objectContaining({ procedureCode: "0281", state: "missing" }),
    ]);
    expect(
      readiness.items.find((i) => i.code === "planned_not_done_0281")?.message,
    ).toMatch(/Audiometria tonal ocupacional.*Exames realizados.*dispensa fundamentada/);
    await expect(generateDocument(staff, exam.id)).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/0281 Audiometria/),
    });
    // Quem não é o examinador recebe FORBIDDEN antes da pendência.
    await expect(
      confirmExaminerConclusion(staff, exam.id, { conclusion: "fit" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/pendente/),
    });
    expect(await admin`select id from aso_examiner_conclusions`).toHaveLength(0);

    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    await confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" });
    expect(await blocking(exam.id)).toEqual([]);
    const doc = await generateDocument(staff, exam.id);
    const content = (await getDocument(staff, doc.id)).content as AsoContent;
    expect(content.schemaVersion).toBe(4);
    expect(content.examiner.rqe).toBe("777");
    expect(content.company.logo).toBeNull();
    expect(content.procedures.clinical.modality).toBe("in_person");
  });

  it("resultado pendente bloqueia até ser marcado disponível (REST PUT)", async () => {
    const exam = await newExam();
    const proc = await addProcedure(staff, exam.id, {
      code: "0281",
      performedAt: "2026-10-18",
      resultStatus: "pending",
    });
    expect(proc.resultStatus).toBe("pending");
    expect(await blocking(exam.id)).toEqual(["planned_result_pending_0281"]);
    await expect(generateDocument(staff, exam.id)).rejects.toMatchObject({
      code: "VALIDATION",
    });
    const params = { params: Promise.resolve({ id: exam.id, procedureId: proc.id }) };
    expect(
      (await SET_RESULT_STATUS(req(staff, "PUT", { resultStatus: "talvez" }), params))
        .status,
    ).toBe(422);
    expect(
      (await SET_RESULT_STATUS(req(ownerB, "PUT", { resultStatus: "available" }), params))
        .status,
    ).toBe(404);
    const ok = await SET_RESULT_STATUS(
      req(staff, "PUT", { resultStatus: "available" }),
      params,
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).resultStatus).toBe("available");
    expect(await blocking(exam.id)).toEqual([]);
    // Só a situação do resultado é editável pelo app_runtime (grant por coluna).
    await expect(
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
        return tx`update health_exam_procedures set performed_at='2026-10-01' where id=${proc.id}`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("admissional aproveita complementar da mesma empresa nos 90 dias anteriores; de outra empresa, não (MED-07)", async () => {
    // Exame anterior na empresa A, 56 dias antes do admissional.
    const prior = await newExam({ examType: "periodic", performedAt: "2026-08-25" });
    await addProcedure(staff, prior.id, { code: "0281", performedAt: "2026-08-25" });
    const admission = await newExam({ examType: "admissional" });
    expect(await blocking(admission.id)).toEqual([]);
    const doc = await generateDocument(staff, admission.id);
    const content = (await getDocument(staff, doc.id)).content as AsoContent;
    expect(content.procedures.complementary).toEqual([
      expect.objectContaining({
        procedureCode: "0281",
        performedAt: "2026-08-25",
        origin: "previous_exam",
      }),
    ]);
    // Periódico não tem janela: o mesmo complementar anterior não vale.
    const periodic = await newExam({ examType: "periodic" });
    expect(await blocking(periodic.id)).toEqual(["planned_not_done_0281"]);

    // Complementar feito na empresa C não migra para o admissional na empresa A.
    await admin`delete from health_exam_procedures where health_exam_id=${prior.id}`;
    await admin`update employees set company_id=${COMPANY_C} where id=${I.employeeA}`;
    const atC = await newExam({ examType: "periodic", performedAt: "2026-09-01" });
    expect(atC.companyId).toBe(COMPANY_C);
    await addProcedure(staff, atC.id, { code: "0281", performedAt: "2026-09-01" });
    await admin`update employees set company_id=${I.companyA} where id=${I.employeeA}`;
    const admissionA = await newExam({ examType: "admissional" });
    expect(admissionA.companyId).toBe(I.companyA);
    expect(await blocking(admissionA.id)).toEqual(["planned_not_done_0281"]);
  });

  it("dispensa: examinador e coordenador médicos registram; owner, equipe e psicólogo não; revogada volta a bloquear", async () => {
    const exam = await newExam({ aptitude: "fit_with_restrictions" });
    // Owner e equipe sem vínculo médico: FORBIDDEN no servidor e 42501 na RLS.
    for (const ctx of [owner, staff])
      await expect(waive(ctx, exam.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const denied = await recordProcedureWaiverAction(exam.id, {
      code: "0281",
      reasonCategory: "not_required_on_occasion",
      justification: WAIVER_TEXT,
    });
    expect(!denied.ok && denied.error.code).toBe("FORBIDDEN");
    const forge = (actor: string, medico: string, basis = "examiner") =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', ${actor}, true)`;
        return tx`insert into aso_procedure_waivers (org_id, company_id, health_exam_id, action, procedure_code, reason_category, justification, author_medico_id, author_basis, recorded_by)
          values ('org_a', ${I.companyA}, ${exam.id}, 'waived', '0281', 'not_required_on_occasion', ${WAIVER_TEXT}, ${medico}, ${basis}, ${actor})`;
      });
    await expect(forge("owner", EXAMINER)).rejects.toMatchObject({ code: "42501" });
    await expect(forge("staff", COORDINATOR, "coordinator")).rejects.toMatchObject({
      code: "42501",
    });
    // Justificativa curta e procedimento fora do plano.
    await expect(
      recordProcedureWaiver(examiner, exam.id, {
        code: "0281",
        reasonCategory: "normative_exception",
        justification: "curta",
      }),
    ).rejects.toMatchObject({ name: "ZodError" });
    await expect(
      recordProcedureWaiver(examiner, exam.id, {
        code: "0283",
        reasonCategory: "normative_exception",
        justification: WAIVER_TEXT,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Examinador médico dispensa: libera a pendência e a confirmação.
    const waiver = await waive(examiner, exam.id);
    expect(waiver).toMatchObject({
      action: "waived",
      authorMedicoId: EXAMINER,
      authorBasis: "examiner",
      recordedBy: "examiner",
    });
    expect(await blocking(exam.id)).toEqual(["aptitude_confirmation_required"]);
    await expect(waive(examiner, exam.id)).rejects.toMatchObject({ code: "VALIDATION" });
    // Revogação forjada por SQL apontando a dispensa com outro procedimento: o gatilho recusa.
    await expect(
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'examiner', true)`;
        return tx`insert into aso_procedure_waivers (org_id, company_id, health_exam_id, action, procedure_code, justification, revokes_id, author_medico_id, author_basis, recorded_by)
          values ('org_a', ${I.companyA}, ${exam.id}, 'revoked', '0283', ${WAIVER_TEXT}, ${waiver.id}, ${EXAMINER}, 'examiner', 'examiner')`;
      }),
    ).rejects.toMatchObject({ code: "23514" });
    await confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" });
    expect(await blocking(exam.id)).toEqual([]);
    const doc = await generateDocument(staff, exam.id);
    const content = (await getDocument(staff, doc.id)).content as AsoContent;
    // A justificativa não vai para o ASO; o aviso registra quem dispensou e o motivo.
    expect(JSON.stringify(content)).not.toContain(WAIVER_TEXT);
    expect(content.warnings.map((w) => w.code)).toContain("planned_waived_0281");

    // Só inclusão: sem UPDATE/DELETE para o app_runtime.
    for (const stmt of ["update", "delete"] as const)
      await expect(
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'examiner', true)`;
          return stmt === "update"
            ? tx`update aso_procedure_waivers set justification='Outro texto bem longo aqui' where id=${waiver.id}`
            : tx`delete from aso_procedure_waivers where id=${waiver.id}`;
        }),
      ).rejects.toMatchObject({ code: "42501" });

    // Revogação: equipe não revoga; examinador revoga e volta a bloquear; não revoga duas vezes.
    await expect(
      revokeProcedureWaiver(staff, exam.id, waiver.id, { justification: WAIVER_TEXT }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const revoked = await revokeProcedureWaiver(examiner, exam.id, waiver.id, {
      justification: "Audiometria passa a ser exigida nesta ocasião.",
    });
    expect(revoked).toMatchObject({ action: "revoked", revokesId: waiver.id });
    expect(await blocking(exam.id)).toEqual(["planned_not_done_0281"]);
    await expect(
      revokeProcedureWaiver(examiner, exam.id, waiver.id, { justification: WAIVER_TEXT }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const history = await listProcedureWaivers(staff, exam.id);
    expect(history.map((w) => [w.action, w.revokedById])).toEqual([
      ["waived", revoked.id],
      ["revoked", null],
    ]);

    // Coordenador em vigor (médico) também dispensa, com a base registrada.
    const byCoordinator = await waive(doctor, exam.id);
    expect(byCoordinator).toMatchObject({
      authorMedicoId: COORDINATOR,
      authorBasis: "coordinator",
    });
    expect(await blocking(exam.id)).toEqual([]);

    // Psicólogo (mesmo como examinador cadastrado por SQL) não dispensa.
    const other = await newExam();
    await admin`update health_exams set doctor_id=${PSYCHOLOGIST} where id=${other.id}`;
    await expect(waive(psy, other.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'psy', true)`;
        return tx`insert into aso_procedure_waivers (org_id, company_id, health_exam_id, action, procedure_code, reason_category, justification, author_medico_id, author_basis, recorded_by)
          values ('org_a', ${I.companyA}, ${other.id}, 'waived', '0281', 'not_required_on_occasion', ${WAIVER_TEXT}, ${PSYCHOLOGIST}, 'examiner', 'psy')`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("REST das dispensas: médico registra (201), equipe 403, cliente 403, outro tenant 404", async () => {
    const exam = await newExam();
    const params = { params: Promise.resolve({ id: exam.id }) };
    const body = {
      code: "0281",
      reasonCategory: "normative_exception",
      justification: WAIVER_TEXT,
    };
    expect((await RECORD_WAIVER(req(staff, "POST", body), params)).status).toBe(403);
    expect(
      (await RECORD_WAIVER(req({ ...owner, role: "client" }, "POST", body), params))
        .status,
    ).toBe(403);
    expect((await RECORD_WAIVER(req(ownerB, "POST", body), params)).status).toBe(404);
    const created = await RECORD_WAIVER(req(examiner, "POST", body), params);
    expect(created.status).toBe(201);
    const { id: waiverId } = await created.json();
    const list = await LIST_WAIVERS(req(staff), params);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([
      expect.objectContaining({ id: waiverId, authorName: "Dr. Examinador Fictício" }),
    ]);
    const revoke = await REVOKE_WAIVER(
      req(examiner, "POST", { justification: "Revogação fictícia por motivo técnico." }),
      { params: Promise.resolve({ id: exam.id, waiverId }) },
    );
    expect(revoke.status).toBe(201);
  });

  it("exame clínico remoto ou sem modalidade (legado) bloqueia prévia, confirmação e fluxo A", async () => {
    const remote = await newExam({
      clinicalExamModality: "remote",
      aptitude: "fit_with_restrictions",
    });
    await addProcedure(staff, remote.id, { code: "0281", performedAt: "2026-10-18" });
    expect(await blocking(remote.id)).toEqual(
      expect.arrayContaining(["clinical_exam_remote"]),
    );
    await expect(
      confirmExaminerConclusion(examiner, remote.id, { conclusion: "fit" }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/presencial/),
    });
    await expect(generateDocument(staff, remote.id)).rejects.toMatchObject({
      code: "VALIDATION",
    });

    // Exame com prévia arquivada que depois vira legado (modalidade apagada por SQL): o fluxo A
    // do ASO assinado também é recusado, com a pendência explícita.
    const exam = await newExam({ aptitude: "unfit" });
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    const preview = await generateDocument(staff, exam.id);
    await admin`update health_exams set clinical_exam_modality=null where id=${exam.id}`;
    const items = (await getAsoReadiness(staff, exam.id)).items;
    expect(items.find((i) => i.severity === "blocking")).toMatchObject({
      code: "clinical_exam_modality_missing",
      message: expect.stringMatching(/presencial ou remoto/),
    });
    await expect(
      registerSignedAso(
        examiner,
        exam.id,
        {
          origin: "examiner",
          previewDocumentId: preview.id,
          signatureMethod: "icp_brasil",
          verificationReference: "Verificador ITI, relatório fictício 001",
          signerName: "Dr. Examinador Fictício",
          signerRegistration: "61002",
          signerUf: "MA",
          conclusion: "unfit",
          signedOn: "2026-10-21",
        },
        new File(["%PDF-1.7\nASO fictício\n%%EOF"], "aso.pdf", {
          type: "application/pdf",
        }),
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/pendente.*presencial ou remoto/),
    });
    expect(await admin`select id from aso_signed_documents`).toHaveLength(0);
  });

  it("PDF da prévia arquivada: do conteúdo arquivado, prévia v3 também; cliente 403; outro tenant e outro exame 404", async () => {
    const exam = await newExam();
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    const doc = await generateDocument(staff, exam.id);
    const params = { params: Promise.resolve({ id: exam.id, docId: doc.id }) };
    const res = await PREVIEW_PDF(req(staff), params);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/aso-previa-v1\.pdf/);
    const html = (htmlToPdf as jest.Mock).mock.calls[0][0] as string;
    expect(html).toContain("PRÉVIA — sem validade como ASO assinado");
    expect(html).toContain("Func A");
    expect(html).toContain("RQE 777");
    expect(html).toContain(doc.contentSha256);

    // Dado alterado depois: o PDF continua o arquivado (imutável).
    await admin`update employees set full_name='Nome Alterado Depois' where id=${I.employeeA}`;
    await PREVIEW_PDF(req(staff), params);
    const again = (htmlToPdf as jest.Mock).mock.calls[1][0] as string;
    expect(again).toContain("Func A");
    expect(again).not.toContain("Nome Alterado Depois");

    // Prévia v3 arquivada (anterior à NOB-110) continua gerando PDF.
    const v3: Record<string, unknown> = {
      ...((await getDocument(staff, doc.id)).content as Record<string, unknown>),
      schemaVersion: 3,
    };
    delete v3.riskGroups;
    const v3Hash = asoContentHash(v3 as unknown as AsoContent);
    const [legacyDoc] =
      await admin`insert into aso_documents (org_id, company_id, health_exam_id, version, content, content_sha256, generated_by)
      values ('org_a', ${I.companyA}, ${exam.id}, 2, ${admin.json(v3 as never)}, ${v3Hash}, 'staff') returning id`;
    const legacy = await PREVIEW_PDF(req(staff), {
      params: Promise.resolve({ id: exam.id, docId: legacyDoc.id as string }),
    });
    expect(legacy.status).toBe(200);
    expect((htmlToPdf as jest.Mock).mock.calls[2][0]).toContain("Ruído contínuo");

    // Conteúdo adulterado (hash não confere): recusa.
    const [tampered] =
      await admin`insert into aso_documents (org_id, company_id, health_exam_id, version, content, content_sha256, generated_by)
      values ('org_a', ${I.companyA}, ${exam.id}, 3, ${admin.json(v3 as never)}, ${createHash("sha256").update("x").digest("hex")}, 'staff') returning id`;
    expect(
      (
        await PREVIEW_PDF(req(staff), {
          params: Promise.resolve({ id: exam.id, docId: tampered.id as string }),
        })
      ).status,
    ).toBe(422);

    // Perfil cliente, outro tenant e prévia de outro exame.
    expect((await PREVIEW_PDF(req({ ...owner, role: "client" }), params)).status).toBe(
      403,
    );
    expect((await PREVIEW_PDF(req(ownerB), params)).status).toBe(404);
    const other = await newExam();
    expect(
      (
        await PREVIEW_PDF(req(staff), {
          params: Promise.resolve({ id: other.id, docId: doc.id }),
        })
      ).status,
    ).toBe(404);
    expect(htmlToPdf).toHaveBeenCalledTimes(3);
  });

  const signedFields = (previewDocumentId: string, conclusion = "unfit") => ({
    origin: "examiner",
    previewDocumentId,
    signatureMethod: "icp_brasil",
    verificationReference: "Verificador ITI, relatório fictício 001",
    signerName: "Dr. Examinador Fictício",
    signerRegistration: "61002",
    signerUf: "MA",
    conclusion,
    signedOn: "2026-10-21",
  });
  const signedPdf = () =>
    new File(["%PDF-1.7\nASO assinado fictício\n%%EOF"], "aso.pdf", {
      type: "application/pdf",
    });

  it("ASO assinado sobre prévia v3: o novo esquema não o desatualiza; a conclusão sim; com bloqueio, não comparável", async () => {
    const exam = await newExam({ aptitude: "unfit" });
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    const preview = await generateDocument(staff, exam.id);
    await registerSignedAso(examiner, exam.id, signedFields(preview.id), signedPdf());
    const vigente = async () =>
      (await listSignedAsos(staff, exam.id)).find((d) => d.replacedById === null);
    expect(await vigente()).toMatchObject({ outdated: false, outdatedComparable: true });

    // A prévia assinada passa a ter o leiaute v3 (anterior à NOB-110): hash diferente da
    // composição v4 atual, mesmos fatos. Não pode aparecer como desatualizado.
    const v4 = structuredClone((await getDocument(staff, preview.id)).content) as {
      schemaVersion: number;
      riskGroups?: unknown;
      company: { logo?: unknown };
      examiner: { rqe?: unknown };
      procedures: {
        clinical: { performedAt: string };
        complementary: { origin?: string }[];
      };
    };
    const v3 = {
      ...v4,
      schemaVersion: 3,
      riskGroups: undefined,
      company: { ...v4.company, logo: undefined },
      examiner: { ...v4.examiner, rqe: undefined },
      procedures: {
        clinical: { performedAt: v4.procedures.clinical.performedAt },
        complementary: v4.procedures.complementary.map(
          ({ origin: _origin, ...rest }) => rest,
        ),
      },
    };
    const v3Json = JSON.parse(JSON.stringify(v3)) as AsoContent;
    const v3Hash = asoContentHash(v3Json);
    await admin`update aso_documents set content=${admin.json(v3Json as never)}, content_sha256=${v3Hash} where id=${preview.id}`;
    expect(v3Hash).not.toBe(asoContentHash(v4 as unknown as AsoContent));
    expect(await vigente()).toMatchObject({ outdated: false, outdatedComparable: true });

    // Mudança real (conclusão do exame): desatualizado.
    const input = {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      clinicalExamModality: "in_person",
    };
    await updateHealthExam("org_a", exam.id, {
      ...input,
      aptitude: "fit",
    } as Parameters<typeof updateHealthExam>[2]);
    expect(await vigente()).toMatchObject({ outdated: true, outdatedComparable: true });

    // Conferência com bloqueio (modalidade apagada): não comparável e não desatualizado.
    await admin`update health_exams set clinical_exam_modality=null where id=${exam.id}`;
    expect(await vigente()).toMatchObject({ outdated: false, outdatedComparable: false });
  });

  it("logo: o conteúdo guarda só o caminho; nada lê o storage fora do PDF; falha do storage não muda o hash", async () => {
    const logoPath = "org_a/logos/0f8b6c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b.png";
    await admin`update companies set logo_path=${logoPath} where id=${I.companyA}`;
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    (downloadCompanyLogo as jest.Mock).mockResolvedValue(png);
    const exam = await newExam({ aptitude: "unfit" });
    await addProcedure(staff, exam.id, { code: "0281", performedAt: "2026-10-18" });
    await getAsoReadiness(staff, exam.id);
    const doc = await generateDocument(staff, exam.id);
    await registerSignedAso(examiner, exam.id, signedFields(doc.id), signedPdf());
    await listSignedAsos(staff, exam.id);
    expect(downloadCompanyLogo).not.toHaveBeenCalled();
    const content = (await getDocument(staff, doc.id)).content as AsoContent;
    expect(content.company.logo).toEqual({ path: logoPath });

    // Storage fora do ar: a composição é a mesma (o vigente não fica desatualizado).
    (downloadCompanyLogo as jest.Mock).mockRejectedValue(
      new Error("storage indisponível"),
    );
    expect(
      (await listSignedAsos(staff, exam.id)).find((d) => d.replacedById === null),
    ).toMatchObject({ outdated: false });

    // O PDF lê o logo ao imprimir; falhou, sai sem logo.
    const params = { params: Promise.resolve({ id: exam.id, docId: doc.id }) };
    (downloadCompanyLogo as jest.Mock).mockResolvedValue(png);
    expect((await PREVIEW_PDF(req(staff), params)).status).toBe(200);
    expect(downloadCompanyLogo).toHaveBeenCalledWith(logoPath);
    expect((htmlToPdf as jest.Mock).mock.calls[0][0]).toContain("data:image/png;base64,");
    (downloadCompanyLogo as jest.Mock).mockRejectedValue(
      new Error("storage indisponível"),
    );
    expect((await PREVIEW_PDF(req(staff), params)).status).toBe(200);
    expect((htmlToPdf as jest.Mock).mock.calls[1][0]).not.toContain("data:image");

    // Caminho fora do leiaute do upload deste tenant: sem referência no conteúdo.
    await admin`update companies set logo_path=${"org_b/logos/0f8b6c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b.png"} where id=${I.companyA}`;
    const other = await newExam({ aptitude: "unfit" });
    await addProcedure(staff, other.id, { code: "0281", performedAt: "2026-10-18" });
    const otherDoc = await generateDocument(staff, other.id);
    expect(
      ((await getDocument(staff, otherDoc.id)).content as AsoContent).company.logo,
    ).toBeNull();
  });

  it("dispensa é ato clínico: exame e funcionário com dispensa não são excluídos (IN_USE)", async () => {
    const exam = await newExam();
    await waive(examiner, exam.id);
    await expect(deleteHealthExam("org_a", exam.id)).rejects.toMatchObject({
      code: "IN_USE",
      message: expect.stringMatching(/dispensa médica/),
    });
    await expect(deleteEmployee("org_a", I.employeeA)).rejects.toMatchObject({
      code: "IN_USE",
      message: expect.stringMatching(/dispensa médica/),
    });
    expect(await admin`select id from health_exams where id=${exam.id}`).toHaveLength(1);
    expect(await admin`select id from aso_procedure_waivers`).toHaveLength(1);
  });

  it("dispensa do examinador vale só enquanto ele for o examinador; a do coordenador continua", async () => {
    const OTHER_EXAMINER = "aaaaaaaa-0000-4000-8000-000000000145";
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, affiliation, status)
      values (${OTHER_EXAMINER}, 'org_a', 'Dra. Outra Examinadora Fictícia', '61004', 'physician', 'MA', 'external', 'active')`;
    const exam = await newExam();
    await waive(examiner, exam.id);
    expect(await blocking(exam.id)).toEqual([]);
    // Examinador trocado: a dispensa dele deixa de contar e o histórico mostra por quê.
    await admin`update health_exams set doctor_id=${OTHER_EXAMINER} where id=${exam.id}`;
    expect(await blocking(exam.id)).toEqual(["planned_not_done_0281"]);
    expect(await listProcedureWaivers(staff, exam.id)).toEqual([
      expect.objectContaining({
        authorBasis: "examiner",
        supersededByExaminerChange: true,
      }),
    ]);
    // Voltou o examinador: volta a valer.
    await admin`update health_exams set doctor_id=${EXAMINER} where id=${exam.id}`;
    expect(await blocking(exam.id)).toEqual([]);

    // Dispensa do coordenador em vigor continua valendo com outro examinador.
    const second = await newExam();
    await admin`update health_exams set doctor_id=${OTHER_EXAMINER} where id=${second.id}`;
    const byCoordinator = await waive(doctor, second.id);
    expect(byCoordinator).toMatchObject({ authorBasis: "coordinator" });
    expect(await blocking(second.id)).toEqual([]);
    await admin`update health_exams set doctor_id=${EXAMINER} where id=${second.id}`;
    expect(await blocking(second.id)).toEqual([]);
    expect(await listProcedureWaivers(staff, second.id)).toEqual([
      expect.objectContaining({ supersededByExaminerChange: false }),
    ]);
  });
});
