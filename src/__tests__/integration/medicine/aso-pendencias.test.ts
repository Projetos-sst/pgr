/**
 * NOB-110 contra Postgres efêmero: ASO pendente por complementar previsto no plano aprovado
 * (questionário 2026, P3) por tipo de exame e periodicidade (em dia no periódico), resultado
 * pendente e interpretação normal/alterado, aproveitamento do admissional só com aceite do médico
 * responsável pelo PCMSO (NR-7 7.5.17; mesma empresa, MED-07), dispensa só por exceção da NR-7 do
 * coordenador (servidor + RLS + gatilho), dispensa legada sem efeito, revogação, exame clínico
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
  annulHealthExam,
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
  listProcedureReuses,
  listProcedureWaivers,
  recordProcedureReuse,
  recordProcedureWaiver,
  revokeProcedureReuse,
  revokeProcedureWaiver,
} from "@/shared/server/medicine/aso-core";
import {
  listSignedAsos,
  registerSignedAso,
} from "@/shared/server/medicine/aso-signed-core";
import {
  recordProcedureReuseAction,
  recordProcedureWaiverAction,
} from "@/shared/server/actions/medicine/aso";
import { PUT as SET_RESULT_STATUS } from "@/app/api/v1/health-exams/[id]/procedures/[procedureId]/route";
import {
  GET as LIST_WAIVERS,
  POST as RECORD_WAIVER,
} from "@/app/api/v1/health-exams/[id]/procedure-waivers/route";
import { POST as REVOKE_WAIVER } from "@/app/api/v1/health-exams/[id]/procedure-waivers/[waiverId]/revoke/route";
import {
  GET as LIST_REUSES,
  POST as RECORD_REUSE,
} from "@/app/api/v1/health-exams/[id]/procedure-reuses/route";
import { POST as REVOKE_REUSE } from "@/app/api/v1/health-exams/[id]/procedure-reuses/[reuseId]/revoke/route";
import { GET as PREVIEW_PDF } from "@/app/api/v1/health-exams/[id]/aso-documents/[docId]/pdf/route";
import { linkByInvitation as link } from "../_helpers/professional-link";
import { adminClient, applyMigrations } from "../_helpers/db";
import { recordExaminerNote } from "../_helpers/examiner-note";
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
const WAIVER_TEXT = "Audiometria de agosto aceita no demissional (NR-7 Anexo II, 4.1.1).";
const REUSE_TEXT = "Audiometria recente na mesma empresa, mesma exposição.";
const ANEXO_II = "nr7_anexo2_4_1_1_audiometria";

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

  const newExam = async (overrides: Record<string, unknown> = {}) => {
    const exam = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
      ...overrides,
    } as Parameters<typeof createHealthExam>[1]);
    // F2b (0110): o examinador registra o atendimento no prontuário (pré-requisito do fluxo A).
    await recordExaminerNote(admin, exam.id);
    return exam;
  };

  const blocking = async (examId: string) =>
    (await getAsoReadiness(staff, examId)).items
      .filter((i) => i.severity === "blocking")
      .map((i) => i.code);

  const waive = (ctx: TenantContext, examId: string, normativeRef = ANEXO_II) =>
    recordProcedureWaiver(ctx, examId, {
      code: "0281",
      reasonCategory: "normative_exception",
      normativeRef,
      justification: WAIVER_TEXT,
    });

  /** Exame anterior do funcionário A com audiometria (resultado disponível) na data dada. */
  const priorAudiometry = async (performedAt: string) => {
    const prior = await newExam({ examType: "periodic", performedAt });
    const proc = await addProcedure(staff, prior.id, { code: "0281", performedAt });
    return { exam: prior, proc };
  };

  /** Demissional com audiometria anterior em 120 dias: a exceção do Anexo II 4.1.1 vale. */
  const dismissalWithPrior = async () => {
    await priorAudiometry("2026-08-25");
    return newExam({ examType: "dismissal" });
  };

  const asRuntime = <T>(actor: string, fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', ${actor}, true)`;
      return fn(tx);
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
    ).toMatch(
      /Audiometria tonal ocupacional.*Exames realizados.*exceção prevista na NR-7, registrada pelo médico responsável pelo PCMSO/,
    );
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
    expect(content.schemaVersion).toBe(5);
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
    // Interpretação (dado clínico): só o examinador do exame ou o coordenador em vigor, como
    // médico com identidade verificada. Owner, equipe e psicólogo: 403.
    for (const who of [staff, owner, psy])
      expect(
        (
          await SET_RESULT_STATUS(
            req(who, "PUT", { resultInterpretation: "altered" }),
            params,
          )
        ).status,
      ).toBe(403);
    await expect(
      addProcedure(staff, exam.id, {
        code: "1448",
        performedAt: "2026-10-18",
        resultInterpretation: "normal",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const altered = await SET_RESULT_STATUS(
      req(examiner, "PUT", { resultInterpretation: "altered" }),
      params,
    );
    expect(altered.status).toBe(200);
    expect(await altered.json()).toMatchObject({
      resultStatus: "available",
      resultInterpretation: "altered",
    });
    // Coordenador em vigor também registra.
    expect(
      (
        await SET_RESULT_STATUS(
          req(doctor, "PUT", { resultInterpretation: "normal" }),
          params,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await SET_RESULT_STATUS(
          req(examiner, "PUT", {
            resultStatus: "pending",
            resultInterpretation: "normal",
          }),
          params,
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await SET_RESULT_STATUS(
          req(staff, "PUT", { resultInterpretation: "talvez" }),
          params,
        )
      ).status,
    ).toBe(422);
    // A equipe pode marcar o resultado como pendente (limpa a interpretação).
    const backToPending = await SET_RESULT_STATUS(
      req(staff, "PUT", { resultStatus: "pending" }),
      params,
    );
    expect(await backToPending.json()).toMatchObject({
      resultStatus: "pending",
      resultInterpretation: null,
    });
    // Banco: gatilho barra quem não é ator clínico (42501); o CHECK barra interpretação com
    // resultado pendente mesmo para o examinador (23514).
    await expect(
      asRuntime(
        "staff",
        (tx) =>
          tx`update health_exam_procedures set result_interpretation='altered' where id=${proc.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime(
        "psy",
        (tx) =>
          tx`update health_exam_procedures set result_status='available', result_interpretation='normal' where id=${proc.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime(
        "examiner",
        (tx) =>
          tx`update health_exam_procedures set result_interpretation='altered' where id=${proc.id}`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // Interpretação não vai para o conteúdo do ASO.
    await SET_RESULT_STATUS(
      req(examiner, "PUT", {
        resultStatus: "available",
        resultInterpretation: "altered",
      }),
      params,
    );
    const preview = await generateDocument(staff, exam.id);
    expect(JSON.stringify((await getDocument(staff, preview.id)).content)).not.toMatch(
      /altered|alterad|interpreta/i,
    );
    // Só a situação do resultado é editável pelo app_runtime (grant por coluna).
    await expect(
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
        return tx`update health_exam_procedures set performed_at='2026-10-01' where id=${proc.id}`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("exigência por tipo de exame: item não exigido em outro tipo não bloqueia; item legado sem tipos é exigido com aviso", async () => {
    const back = await newExam({ examType: "return_to_work" });
    expect((await getAsoReadiness(staff, back.id)).planned).toEqual([]);
    expect(await blocking(back.id)).not.toContain("planned_not_done_0281");
    const change = await newExam({ examType: "change_of_function" });
    expect(await blocking(change.id)).not.toContain("planned_not_done_0281");
    await generateDocument(staff, back.id);

    // Plano anterior ao cronograma (tipos nulos): exigido em todo exame, com aviso ao coordenador.
    await admin`update medical_exam_plan_items set exam_types=null, periodicity_months=null where org_id='org_a'`;
    const readiness = await getAsoReadiness(staff, back.id);
    expect(readiness.items.map((i) => i.code)).toEqual(
      expect.arrayContaining(["planned_not_done_0281", "plan_item_types_undefined_0281"]),
    );
  });

  it("periódico em dia: resultado disponível anterior na mesma empresa dentro da periodicidade do plano", async () => {
    await priorAudiometry("2026-08-25");
    const periodic = await newExam({ examType: "periodic" });
    expect(await blocking(periodic.id)).toEqual([]);
    const readiness = await getAsoReadiness(staff, periodic.id);
    expect(readiness.planned).toEqual([
      expect.objectContaining({
        state: "up_to_date",
        performedAt: "2026-08-25",
        periodicity: { months: 12, nextDueOn: "2027-08-25" },
      }),
    ]);
    expect(
      readiness.items.find((i) => i.code === "planned_up_to_date_0281")?.message,
    ).toMatch(/em dia \(realizado em 25\/08\/2026\)/);
    // O mesmo complementar não atende o admissional sem aceite (não é automático).
    const admission = await newExam({ examType: "admissional" });
    expect(await blocking(admission.id)).toEqual(["planned_not_done_0281"]);
  });

  it("aproveitamento no admissional não é automático: só o coordenador em vigor aceita (NR-7 7.5.17)", async () => {
    const { proc } = await priorAudiometry("2026-08-25");
    const admission = await newExam({ examType: "admissional" });
    const readiness = await getAsoReadiness(staff, admission.id);
    expect(await blocking(admission.id)).toEqual(["planned_not_done_0281"]);
    expect(readiness.planned).toEqual([
      expect.objectContaining({
        state: "missing",
        reuseCandidates: [expect.objectContaining({ sourceProcedureId: proc.id })],
      }),
    ]);
    expect(
      readiness.items.find((i) => i.code === "planned_not_done_0281")?.message,
    ).toMatch(/disponível para aproveitamento — requer aceite do médico responsável/);
    const input = { sourceProcedureId: proc.id, justification: REUSE_TEXT };

    // Examinador, owner, equipe e psicólogo não aceitam (servidor e RLS).
    for (const ctx of [examiner, owner, staff, psy])
      await expect(recordProcedureReuse(ctx, admission.id, input)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    const denied = await recordProcedureReuseAction(admission.id, input);
    expect(!denied.ok && denied.error.code).toBe("FORBIDDEN");
    const forge = (actor: string, medico: string, source = proc.id) =>
      asRuntime(
        actor,
        (tx) =>
          tx`insert into aso_procedure_reuses (org_id, company_id, health_exam_id, action, source_procedure_id, procedure_code, justification, author_medico_id, recorded_by)
          values ('org_a', ${I.companyA}, ${admission.id}, 'accepted', ${source}, '0281', ${REUSE_TEXT}, ${medico}, ${actor})`,
      );
    await expect(forge("examiner", EXAMINER)).rejects.toMatchObject({ code: "42501" });
    await expect(forge("staff", COORDINATOR)).rejects.toMatchObject({ code: "42501" });
    await expect(
      recordProcedureReuse(doctor, admission.id, { ...input, justification: "curta" }),
    ).rejects.toMatchObject({ name: "ZodError" });

    // Coordenador em vigor aceita: atende ao previsto e entra no item d com a data de origem.
    const accepted = await recordProcedureReuse(doctor, admission.id, input);
    expect(accepted).toMatchObject({
      action: "accepted",
      sourceProcedureId: proc.id,
      procedureCode: "0281",
      authorMedicoId: COORDINATOR,
      recordedBy: "doctor",
    });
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
    expect(JSON.stringify(content)).not.toContain(REUSE_TEXT);
    await expect(recordProcedureReuse(doctor, admission.id, input)).rejects.toMatchObject(
      {
        code: "VALIDATION",
      },
    );
    // Gatilho: um só aceite vigente por procedimento (mesmo forjado pelo coordenador).
    await expect(forge("doctor", COORDINATOR)).rejects.toMatchObject({ code: "23505" });

    // Só inclusão: sem UPDATE/DELETE.
    for (const stmt of ["update", "delete"] as const)
      await expect(
        asRuntime("doctor", (tx) =>
          stmt === "update"
            ? tx`update aso_procedure_reuses set justification='Outro texto bem longo aqui' where id=${accepted.id}`
            : tx`delete from aso_procedure_reuses where id=${accepted.id}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });

    // Revogação: só o coordenador; volta a bloquear; não revoga duas vezes.
    await expect(
      revokeProcedureReuse(examiner, admission.id, accepted.id, {
        justification: REUSE_TEXT,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const revoked = await revokeProcedureReuse(doctor, admission.id, accepted.id, {
      justification: "Exposição mudou: refazer a audiometria.",
    });
    expect(revoked).toMatchObject({ action: "revoked", revokesId: accepted.id });
    expect(await blocking(admission.id)).toEqual(["planned_not_done_0281"]);
    await expect(
      revokeProcedureReuse(doctor, admission.id, accepted.id, {
        justification: REUSE_TEXT,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(
      (await listProcedureReuses(staff, admission.id)).map((r) => [
        r.action,
        r.revokedById,
      ]),
    ).toEqual([
      ["accepted", revoked.id],
      ["revoked", null],
    ]);

    // Aproveitamento é ato clínico: o exame não é excluído. NOB-110 (F2a): exame nenhum é excluído
    // pelo app (REVOKE DELETE na 0108); antes a recusa vinha da conferência do aproveitamento.
    await expect(
      asRuntime("staff", (tx) => tx`delete from health_exams where id = ${admission.id}`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("A5: o exame de ORIGEM de um aproveitamento vigente não é excluído (app → IN_USE; SQL direto do app_runtime → 23503)", async () => {
    const { exam: source, proc } = await priorAudiometry("2026-08-25");
    const admission = await newExam({ examType: "admissional" });
    const accepted = await recordProcedureReuse(doctor, admission.id, {
      sourceProcedureId: proc.id,
      justification: REUSE_TEXT,
    });
    // NOB-110 (F2a): o exame não é excluído pelo app (REVOKE DELETE, 0108; antes o gatilho da 0106
    // barrava com 23503 health_exams_in_use) e a anulação da ORIGEM também é recusada enquanto o
    // aceite valer.
    await expect(
      annulHealthExam(staff, source.id, "Audiometria registrada no exame errado."),
    ).rejects.toMatchObject({
      code: "IN_USE",
      message: expect.stringMatching(/aproveitado/),
    });
    await expect(
      asRuntime("staff", (tx) => tx`delete from health_exams where id = ${source.id}`),
    ).rejects.toMatchObject({ code: "42501" });
    const [{ n }] =
      await admin`select count(*)::int as n from health_exam_procedures where id = ${proc.id}`;
    expect(n).toBe(1);
    expect(await blocking(admission.id)).toEqual([]);

    // Revogado o aceite, a origem volta a ser anulável (nada mais depende dela); nunca apagada.
    await revokeProcedureReuse(doctor, admission.id, accepted.id, {
      justification: "Exposição mudou: refazer a audiometria.",
    });
    await expect(
      annulHealthExam(staff, source.id, "Audiometria registrada no exame errado."),
    ).resolves.toMatchObject({ action: "annulled" });
  });

  it("aproveitamento recusado fora dos 90 dias (NR-7 7.5.17), de outra empresa (MED-07) ou fora do admissional", async () => {
    const { proc: old } = await priorAudiometry("2026-07-21");
    const admission = await newExam({ examType: "admissional" });
    expect(
      (await getAsoReadiness(staff, admission.id)).planned?.[0].reuseCandidates,
    ).toEqual([]);
    await expect(
      recordProcedureReuse(doctor, admission.id, {
        sourceProcedureId: old.id,
        justification: REUSE_TEXT,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(
        /fora dos 90 dias anteriores ao exame \(NR-7 7\.5\.17\)/,
      ),
    });
    // A RLS confere a janela também (mesmo forjado pelo coordenador).
    await expect(
      asRuntime(
        "doctor",
        (tx) =>
          tx`insert into aso_procedure_reuses (org_id, company_id, health_exam_id, action, source_procedure_id, procedure_code, justification, author_medico_id, recorded_by)
          values ('org_a', ${I.companyA}, ${admission.id}, 'accepted', ${old.id}, '0281', ${REUSE_TEXT}, ${COORDINATOR}, 'doctor')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });

    // Complementar feito na empresa C não migra para o admissional na empresa A.
    await admin`update employees set company_id=${COMPANY_C} where id=${I.employeeA}`;
    const atC = await newExam({ examType: "periodic", performedAt: "2026-09-01" });
    expect(atC.companyId).toBe(COMPANY_C);
    const procC = await addProcedure(staff, atC.id, {
      code: "0281",
      performedAt: "2026-09-01",
    });
    await admin`update employees set company_id=${I.companyA} where id=${I.employeeA}`;
    await expect(
      recordProcedureReuse(doctor, admission.id, {
        sourceProcedureId: procC.id,
        justification: REUSE_TEXT,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/MED-07 \(decisão do produto\)/),
    });

    // Periódico não tem aproveitamento.
    const { proc: recent } = await priorAudiometry("2026-09-10");
    const periodic = await newExam({ examType: "periodic", performedAt: "2026-10-25" });
    await expect(
      recordProcedureReuse(doctor, periodic.id, {
        sourceProcedureId: recent.id,
        justification: REUSE_TEXT,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/só existe no admissional/),
    });
    expect(await admin`select id from aso_procedure_reuses`).toHaveLength(0);
  });

  it("REST dos aproveitamentos: coordenador registra (201) e revoga (201); equipe 403; cliente 403; outro tenant 404", async () => {
    const { proc } = await priorAudiometry("2026-08-25");
    const admission = await newExam({ examType: "admissional" });
    const params = { params: Promise.resolve({ id: admission.id }) };
    const body = { sourceProcedureId: proc.id, justification: REUSE_TEXT };
    expect((await RECORD_REUSE(req(staff, "POST", body), params)).status).toBe(403);
    expect((await RECORD_REUSE(req(examiner, "POST", body), params)).status).toBe(403);
    expect(
      (await RECORD_REUSE(req({ ...owner, role: "client" }, "POST", body), params))
        .status,
    ).toBe(403);
    expect((await RECORD_REUSE(req(ownerB, "POST", body), params)).status).toBe(404);
    expect(
      (
        await RECORD_REUSE(
          req(doctor, "POST", { ...body, sourceProcedureId: "x" }),
          params,
        )
      ).status,
    ).toBe(422);
    const created = await RECORD_REUSE(req(doctor, "POST", body), params);
    expect(created.status).toBe(201);
    const { id: reuseId } = await created.json();
    const list = await LIST_REUSES(req(staff), params);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([
      expect.objectContaining({ id: reuseId, authorName: "Dra. Coordenadora Fictícia" }),
    ]);
    expect((await LIST_REUSES(req(ownerB), params)).status).toBe(404);
    const revoke = await REVOKE_REUSE(
      req(doctor, "POST", { justification: "Revogação fictícia por motivo técnico." }),
      { params: Promise.resolve({ id: admission.id, reuseId }) },
    );
    expect(revoke.status).toBe(201);
  });

  it("dispensa só do coordenador em vigor, por exceção da NR-7 da lista fechada; examinador, owner, equipe e psicólogo não", async () => {
    const exam = await dismissalWithPrior();
    expect(await blocking(exam.id)).toEqual(["planned_not_done_0281"]);
    // Examinador (NR-7 7.5.4 d), owner, equipe e psicólogo: FORBIDDEN no servidor.
    for (const ctx of [examiner, owner, staff, psy])
      await expect(waive(ctx, exam.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const denied = await recordProcedureWaiverAction(exam.id, {
      code: "0281",
      reasonCategory: "normative_exception",
      normativeRef: ANEXO_II,
      justification: WAIVER_TEXT,
    });
    expect(!denied.ok && denied.error.code).toBe("FORBIDDEN");
    const forge = (
      actor: string,
      medico: string,
      basis: string,
      category = "normative_exception",
      ref: string | null = ANEXO_II,
      examId = exam.id,
    ) =>
      asRuntime(
        actor,
        (tx) =>
          tx`insert into aso_procedure_waivers (org_id, company_id, health_exam_id, action, procedure_code, reason_category, normative_ref, justification, author_medico_id, author_basis, recorded_by)
          values ('org_a', ${I.companyA}, ${examId}, 'waived', '0281', ${category}, ${ref}, ${WAIVER_TEXT}, ${medico}, ${basis}, ${actor})`,
      );
    // O examinador do exame não insere dispensa: como examinador, o gatilho recusa; declarando-se
    // coordenador, a RLS recusa (não é o coordenador em vigor).
    await expect(forge("examiner", EXAMINER, "examiner")).rejects.toMatchObject({
      code: "23514",
    });
    await expect(forge("examiner", EXAMINER, "coordinator")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(forge("staff", COORDINATOR, "coordinator")).rejects.toMatchObject({
      code: "42501",
    });
    // Gatilho: categoria encerrada, sem referência ou exceção que não se aplica.
    await expect(
      forge("doctor", COORDINATOR, "coordinator", "not_required_on_occasion", null),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      forge("doctor", COORDINATOR, "coordinator", "normative_exception", null),
    ).rejects.toMatchObject({ code: "23514" });
    // NR-7 7.5.15 (Quadro 1) saiu da lista fechada (mapeamento Quadro 1 → Tabela 27 pendente).
    await expect(
      forge(
        "doctor",
        COORDINATOR,
        "coordinator",
        "normative_exception",
        "nr7_7_5_15_quadro1",
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // Gatilho confere também a janela do Anexo II 4.1.1: sem audiometria anterior disponível em
    // 120 dias (mesma empresa), recusa mesmo com a referência e o tipo certos.
    const noPrior = await newExam({ examType: "dismissal", performedAt: "2026-10-21" });
    await admin`update health_exam_procedures set result_status='pending' where org_id='org_a' and procedure_code='0281' and health_exam_id <> ${noPrior.id}`;
    await expect(
      forge(
        "doctor",
        COORDINATOR,
        "coordinator",
        "normative_exception",
        ANEXO_II,
        noPrior.id,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await admin`update health_exam_procedures set result_status='available' where org_id='org_a' and procedure_code='0281' and health_exam_id <> ${noPrior.id}`;

    // Entrada: categoria encerrada, referência fora da lista, justificativa curta.
    for (const patch of [
      { reasonCategory: "not_required_on_occasion" },
      { normativeRef: "nr7_inventada" },
      { justification: "curta" },
    ])
      await expect(
        recordProcedureWaiver(doctor, exam.id, {
          code: "0281",
          reasonCategory: "normative_exception",
          normativeRef: ANEXO_II,
          justification: WAIVER_TEXT,
          ...patch,
        }),
      ).rejects.toMatchObject({ name: "ZodError" });
    // 7.5.15 (Quadro 1) fora da lista fechada: recusada na entrada.
    await expect(waive(doctor, exam.id, "nr7_7_5_15_quadro1")).rejects.toMatchObject({
      name: "ZodError",
    });
    // A referência precisa valer para o exame e o procedimento.
    await expect(
      recordProcedureWaiver(doctor, exam.id, {
        code: "0283",
        reasonCategory: "normative_exception",
        normativeRef: ANEXO_II,
        justification: WAIVER_TEXT,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // Periódico antes da audiometria anterior: sem "em dia", a exceção não se aplica ao tipo.
    const periodic = await newExam({ performedAt: "2026-08-20" });
    await expect(waive(doctor, periodic.id)).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/não se aplica ao exame Periódico/),
    });

    // Coordenador com exceção válida: libera a pendência.
    const waiver = await waive(doctor, exam.id);
    expect(waiver).toMatchObject({
      action: "waived",
      reasonCategory: "normative_exception",
      normativeRef: ANEXO_II,
      authorMedicoId: COORDINATOR,
      authorBasis: "coordinator",
      recordedBy: "doctor",
    });
    expect(await blocking(exam.id)).toEqual([]);
    await expect(waive(doctor, exam.id)).rejects.toMatchObject({ code: "VALIDATION" });
    const doc = await generateDocument(staff, exam.id);
    const content = (await getDocument(staff, doc.id)).content as AsoContent;
    expect(JSON.stringify(content)).not.toContain(WAIVER_TEXT);
    expect(content.warnings.map((w) => w.code)).toContain("planned_waived_0281");

    // Só inclusão: sem UPDATE/DELETE para o app_runtime.
    for (const stmt of ["update", "delete"] as const)
      await expect(
        asRuntime("doctor", (tx) =>
          stmt === "update"
            ? tx`update aso_procedure_waivers set justification='Outro texto bem longo aqui' where id=${waiver.id}`
            : tx`delete from aso_procedure_waivers where id=${waiver.id}`,
        ),
      ).rejects.toMatchObject({ code: "42501" });

    // Revogação (regra mantida): equipe não; coordenador revoga e volta a bloquear.
    await expect(
      revokeProcedureWaiver(staff, exam.id, waiver.id, { justification: WAIVER_TEXT }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const revoked = await revokeProcedureWaiver(doctor, exam.id, waiver.id, {
      justification: "Audiometria passa a ser exigida nesta ocasião.",
    });
    expect(revoked).toMatchObject({ action: "revoked", revokesId: waiver.id });
    expect(await blocking(exam.id)).toEqual(["planned_not_done_0281"]);
    await expect(
      revokeProcedureWaiver(doctor, exam.id, waiver.id, { justification: WAIVER_TEXT }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(
      (await listProcedureWaivers(staff, exam.id)).map((w) => [w.action, w.revokedById]),
    ).toEqual([
      ["waived", revoked.id],
      ["revoked", null],
    ]);

    // Dispensa é ato clínico: exame e funcionário não são excluídos (NOB-110, F2a: exame nenhum é
    // excluído pelo app; REVOKE DELETE na 0108).
    await expect(
      asRuntime("staff", (tx) => tx`delete from health_exams where id = ${exam.id}`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(deleteEmployee("org_a", I.employeeA)).rejects.toMatchObject({
      code: "IN_USE",
      message: expect.stringMatching(/dispensa médica/),
    });
  });

  it("Anexo II 4.1.1: janela inclusiva de 120 dias (120 passa, 121 é recusado) no servidor e no gatilho", async () => {
    const forgeWaiver = (examId: string) =>
      asRuntime(
        "doctor",
        (tx) =>
          tx`insert into aso_procedure_waivers (org_id, company_id, health_exam_id, action, procedure_code, reason_category, normative_ref, justification, author_medico_id, author_basis, recorded_by)
          values ('org_a', ${I.companyA}, ${examId}, 'waived', '0281', 'normative_exception', ${ANEXO_II}, ${WAIVER_TEXT}, ${COORDINATOR}, 'coordinator', 'doctor')`,
      );
    // Demissional em 2026-10-20, sem desligamento registrado: a referência é a data do exame.
    // 2026-06-21 = 121 dias antes; 2026-06-22 = 120 dias antes.
    await priorAudiometry("2026-06-21");
    const exam = await newExam({ examType: "dismissal" });
    await expect(waive(doctor, exam.id)).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/120 dias/),
    });
    await expect(forgeWaiver(exam.id)).rejects.toMatchObject({ code: "23514" });
    await priorAudiometry("2026-06-22");
    await expect(waive(doctor, exam.id)).resolves.toMatchObject({ action: "waived" });
    const other = await newExam({ examType: "dismissal" });
    await expect(forgeWaiver(other.id)).resolves.toBeDefined();
  });

  it("resultado pendente nunca é dispensado (servidor e gatilho)", async () => {
    const exam = await dismissalWithPrior();
    await addProcedure(staff, exam.id, {
      code: "0281",
      performedAt: "2026-10-18",
      resultStatus: "pending",
    });
    expect(await blocking(exam.id)).toEqual(["planned_result_pending_0281"]);
    await expect(waive(doctor, exam.id)).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/resultado pendente/),
    });
    await expect(
      asRuntime(
        "doctor",
        (tx) =>
          tx`insert into aso_procedure_waivers (org_id, company_id, health_exam_id, action, procedure_code, reason_category, normative_ref, justification, author_medico_id, author_basis, recorded_by)
          values ('org_a', ${I.companyA}, ${exam.id}, 'waived', '0281', 'normative_exception', ${ANEXO_II}, ${WAIVER_TEXT}, ${COORDINATOR}, 'coordinator', 'doctor')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    expect(await admin`select id from aso_procedure_waivers`).toHaveLength(0);
  });

  it("REST das dispensas: coordenador registra (201); examinador e equipe 403; cliente 403; outro tenant 404", async () => {
    const exam = await dismissalWithPrior();
    const params = { params: Promise.resolve({ id: exam.id }) };
    const body = {
      code: "0281",
      reasonCategory: "normative_exception",
      normativeRef: ANEXO_II,
      justification: WAIVER_TEXT,
    };
    expect((await RECORD_WAIVER(req(staff, "POST", body), params)).status).toBe(403);
    expect((await RECORD_WAIVER(req(examiner, "POST", body), params)).status).toBe(403);
    expect(
      (await RECORD_WAIVER(req({ ...owner, role: "client" }, "POST", body), params))
        .status,
    ).toBe(403);
    expect((await RECORD_WAIVER(req(ownerB, "POST", body), params)).status).toBe(404);
    expect(
      (
        await RECORD_WAIVER(
          req(doctor, "POST", { ...body, reasonCategory: "not_required_on_occasion" }),
          params,
        )
      ).status,
    ).toBe(422);
    const created = await RECORD_WAIVER(req(doctor, "POST", body), params);
    expect(created.status).toBe(201);
    const { id: waiverId } = await created.json();
    const list = await LIST_WAIVERS(req(staff), params);
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual([
      expect.objectContaining({
        id: waiverId,
        normativeRef: ANEXO_II,
        authorName: "Dra. Coordenadora Fictícia",
      }),
    ]);
    const revoke = await REVOKE_WAIVER(
      req(doctor, "POST", { justification: "Revogação fictícia por motivo técnico." }),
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
    expect(await vigente()).toMatchObject({
      outdated: false,
      outdatedComparable: false,
      notComparableReason: "conference_blocked",
    });
  });

  it("A6: o aproveitamento entra na comparação do ASO assinado (prévia v4 × v5; prévia v3 → não comparável)", async () => {
    const { proc } = await priorAudiometry("2026-08-25");
    const exam = await newExam({ examType: "admissional", aptitude: "unfit" });
    const accepted = await recordProcedureReuse(doctor, exam.id, {
      sourceProcedureId: proc.id,
      justification: REUSE_TEXT,
    });
    const preview = await generateDocument(staff, exam.id);
    await registerSignedAso(examiner, exam.id, signedFields(preview.id), signedPdf());
    const vigente = async () =>
      (await listSignedAsos(staff, exam.id)).find((d) => d.replacedById === null);
    expect(await vigente()).toMatchObject({ outdated: false, outdatedComparable: true });
    const v5 = structuredClone((await getDocument(staff, preview.id)).content) as {
      schemaVersion: number;
      specificAptitudes?: unknown;
      procedures: { complementary: { origin?: string }[] };
    };
    expect(v5.procedures.complementary).toEqual([
      expect.objectContaining({ origin: "previous_exam" }),
    ]);
    const archive = async (content: unknown) => {
      const json = JSON.parse(JSON.stringify(content)) as AsoContent;
      await admin`update aso_documents set content=${admin.json(json as never)}, content_sha256=${asoContentHash(json)} where id=${preview.id}`;
    };

    // Prévia v4 com o mesmo aproveitamento: em dia (o hash difere só pelo esquema).
    await archive({ ...v5, schemaVersion: 4, specificAptitudes: undefined });
    expect(await vigente()).toMatchObject({ outdated: false, outdatedComparable: true });
    // Prévia v4 sem o aproveitamento (aceito depois da assinatura): desatualizado.
    await archive({
      ...v5,
      schemaVersion: 4,
      specificAptitudes: undefined,
      procedures: { ...v5.procedures, complementary: [] },
    });
    expect(await vigente()).toMatchObject({ outdated: true, outdatedComparable: true });
    // Prévia v3 (sem registro de aproveitamento) e aproveitamento vigente hoje: não comparável,
    // e a entrega fica bloqueada (A3).
    await archive({
      ...v5,
      schemaVersion: 3,
      specificAptitudes: undefined,
      procedures: { ...v5.procedures, complementary: [] },
    });
    expect(await vigente()).toMatchObject({
      outdated: false,
      outdatedComparable: false,
      notComparableReason: "reuse_after_preview",
    });

    // Prévia v5 (atual) e aproveitamento revogado depois da assinatura: o previsto volta a faltar,
    // a conferência bloqueia e o ASO assinado não é comparável (entrega e S-2220 bloqueados).
    await archive(v5);
    expect(await vigente()).toMatchObject({ outdated: false, outdatedComparable: true });
    await revokeProcedureReuse(doctor, exam.id, accepted.id, {
      justification: "Exposição mudou: refazer a audiometria.",
    });
    expect(await vigente()).toMatchObject({
      outdated: false,
      outdatedComparable: false,
      notComparableReason: "conference_blocked",
    });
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

  it("dispensa anterior à revisão clínica (examinador ou “não exigido nesta ocasião”) fica no histórico, sem efeito", async () => {
    const exam = await dismissalWithPrior();
    await admin.unsafe(
      "alter table public.aso_procedure_waivers disable trigger aso_procedure_waivers_normative_guard",
    );
    try {
      await admin`insert into aso_procedure_waivers (org_id, company_id, health_exam_id, action, procedure_code, reason_category, justification, author_medico_id, author_basis, recorded_by)
        values ('org_a', ${I.companyA}, ${exam.id}, 'waived', '0281', 'not_required_on_occasion', ${WAIVER_TEXT}, ${EXAMINER}, 'examiner', 'examiner'),
               ('org_a', ${I.companyA}, ${exam.id}, 'waived', '0281', 'normative_exception', ${WAIVER_TEXT}, ${COORDINATOR}, 'coordinator', 'doctor')`;
    } finally {
      await admin.unsafe(
        "alter table public.aso_procedure_waivers enable trigger aso_procedure_waivers_normative_guard",
      );
    }
    expect(await blocking(exam.id)).toEqual(["planned_not_done_0281"]);
    expect(
      (await listProcedureWaivers(staff, exam.id)).map((w) => [
        w.reasonCategory,
        w.normativeRef,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["not_required_on_occasion", null],
        ["normative_exception", null],
      ]),
    );
    // Não impede a dispensa normativa do coordenador.
    await waive(doctor, exam.id);
    expect(await blocking(exam.id)).toEqual([]);
  });
});
