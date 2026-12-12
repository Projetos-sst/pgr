/**
 * NOB-110 (F2b, frente 3; NR-7 7.6.1 e CEM art. 87): todo ASO do fluxo A (assinado pelo médico
 * examinador na plataforma) tem o registro clínico do atendimento no prontuário, feito pelo próprio
 * examinador do exame. Sem ele, a confirmação de apto/inapto e o registro do ASO assinado do fluxo A
 * são recusados (servidor, Server Action, REST e banco); a prévia só avisa. Em `70650bd8` (topo da
 * F2a) o ASO do fluxo A era registrado sem nenhuma nota clínica: as recusas abaixo eram aceitas.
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
jest.mock("@/shared/integrations/storage/documents-storage", () => {
  const actual = jest.requireActual("@/shared/integrations/storage/documents-storage");
  return {
    signedAsoPath: actual.signedAsoPath,
    asoDeliveryEvidencePath: actual.asoDeliveryEvidencePath,
    SIGNED_DOWNLOAD_URL_TTL_SECONDS: actual.SIGNED_DOWNLOAD_URL_TTL_SECONDS,
    putSignedAsoObject: jest.fn(),
    putAsoDeliveryEvidence: jest.fn(),
    removeDocumentObject: jest.fn(),
    getSignedDownloadUrl: jest.fn(),
  };
});
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  putSignedAsoObject,
  removeDocumentObject,
} from "@/shared/integrations/storage/documents-storage";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  addProcedure,
  confirmExaminerConclusion,
  generateDocument,
} from "@/shared/server/medicine/aso-core";
import { registerSignedAso } from "@/shared/server/medicine/aso-signed-core";
import { addClinicalNote } from "@/shared/server/medicine/clinical-record-core";
import {
  confirmExaminerConclusionAction,
  registerSignedAsoAction,
} from "@/shared/server/actions/medicine/aso";
import { POST as REGISTER } from "@/app/api/v1/health-exams/[id]/signed-asos/route";
import { POST as CONFIRM } from "@/app/api/v1/health-exams/[id]/examiner-conclusions/route";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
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
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000f1";
const EXAMINER = "aaaaaaaa-0000-4000-8000-0000000000f2";
const NOTE = "EXEMPLO-PRONTUARIO-F2B anamnese e exame físico fictícios";

const pdf = (text = "ASO assinado fictício F2b") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });
const examinerFields = (previewDocumentId: string, conclusion = "fit") => ({
  origin: "examiner",
  previewDocumentId,
  signatureMethod: "icp_brasil",
  verificationReference: "Verificador ITI, relatório fictício F2b",
  signerName: "Dr. Examinador Fictício",
  signerRegistration: "71002",
  signerUf: "MA",
  conclusion,
  signedOn: "2026-10-21",
});
const formOf = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set("file", pdf());
  return form;
};
const restReq = (ctx: TenantContext, method = "GET", body?: FormData | string) =>
  new NextRequest("http://localhost/api/v1/health-exams", {
    method,
    body,
    headers: {
      ...(typeof body === "string" ? { "content-type": "application/json" } : {}),
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

(enabled ? describe : describe.skip)(
  "F2b: registro clínico do examinador ligado ao ASO do fluxo A",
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
      (putSignedAsoObject as jest.Mock).mockResolvedValue(undefined);
      (removeDocumentObject as jest.Mock).mockResolvedValue(undefined);
      await seedPgrBase(admin);
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('examiner','e@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','examiner','collaborator')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
        (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '71001', 'physician', 'MA', '961', 'internal', 'active'),
        (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '71002', 'physician', 'MA', null, 'external', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
        values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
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
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      const plan = await createDraft(staff, I.companyA);
      for (const item of (await getPlan(staff, plan.id)).items)
        await decideItem(doctor, plan.id, item.id, {
          decision: "kept",
          periodicity: "Admissional, anual e demissional",
        });
      await approve(doctor, plan.id, { note: "Aprovação fictícia F2b." });
    });

    const examInput = {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1];

    /** Exame com 0281 previsto e realizado (normal) e prévia gerada pelo app. */
    const examWithPreview = async (over: Partial<typeof examInput> = {}) => {
      const exam = await createHealthExam("org_a", { ...examInput, ...over });
      await addProcedure(examiner, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const preview = await generateDocument(staff, exam.id);
      return { exam, preview };
    };
    const restrictedExam = async () => {
      const exam = await createHealthExam("org_a", {
        ...examInput,
        aptitude: "fit_with_restrictions",
      } as typeof examInput);
      await addProcedure(examiner, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      return exam;
    };

    const as = <T>(actor: string, fn: (tx: postgres.TransactionSql) => Promise<T>) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      }) as Promise<T>;
    const forgeSigned = (examId: string, previewId: string) =>
      as(
        "examiner",
        (
          tx,
        ) => tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin,
        preview_document_id, signature_method, verification_reference, signer_name, signer_registration, signer_uf,
        conclusion, signed_on, storage_path, file_sha256, size_bytes, registered_by)
        values (gen_random_uuid(), 'org_a', ${I.companyA}, ${examId}, 'examiner', ${previewId}, 'icp_brasil',
          'Verificador ITI, relatório fictício F2b', 'Dr. Examinador Fictício', '71002', 'MA', 'fit',
          '2026-10-21', ${"org_a/f2b/" + Math.random()}, ${"c".repeat(64)}, 10, 'examiner')`,
      );
    const forgeConclusion = (examId: string) =>
      as(
        "examiner",
        (
          tx,
        ) => tx`insert into aso_examiner_conclusions (org_id, company_id, health_exam_id, conclusion,
        recorded_aptitude, examiner_medico_id, confirmed_by)
        values ('org_a', ${I.companyA}, ${examId}, 'fit', 'fit_with_restrictions', ${EXAMINER}, 'examiner')`,
      );
    const errorOf = (p: Promise<unknown>) =>
      p.then(
        () => "OK",
        (e: { code?: string; constraint_name?: string }) => ({
          code: e.code,
          constraint_name: e.constraint_name,
        }),
      );

    it("fluxo A sem nota do examinador: registro do ASO recusado (núcleo, Action e REST)", async () => {
      const { exam, preview } = await examWithPreview();
      await expect(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      (requireOfficeStaff as jest.Mock).mockResolvedValue(examiner);
      expect(
        await registerSignedAsoAction(exam.id, formOf(examinerFields(preview.id))),
      ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
      const res = await REGISTER(
        restReq(examiner, "POST", formOf(examinerFields(preview.id))),
        params(exam.id),
      );
      expect(res.status).toBe(422);
      const [{ n }] =
        await admin`select count(*)::int as n from aso_signed_documents where health_exam_id=${exam.id}`;
      expect(n).toBe(0);
      // O arquivo enviado é removido (compensação).
      expect(removeDocumentObject).toHaveBeenCalled();
    });

    it("nota só da coordenadora não conta: recusado; com a nota do examinador: registrado", async () => {
      const { exam, preview } = await examWithPreview();
      await addClinicalNote(doctor, exam.id, {
        content: "Nota fictícia da coordenadora.",
      });
      await expect(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      const signed = await registerSignedAso(
        examiner,
        exam.id,
        examinerFields(preview.id),
        pdf(),
      );
      expect(signed.origin).toBe("examiner");
    });

    it("confirmação de apto/inapto sem nota do examinador: recusada (núcleo, Action e REST)", async () => {
      const exam = await restrictedExam();
      await expect(
        confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      (requireOfficeStaff as jest.Mock).mockResolvedValue(examiner);
      expect(
        await confirmExaminerConclusionAction(exam.id, { conclusion: "fit" }),
      ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
      const res = await CONFIRM(
        restReq(examiner, "POST", JSON.stringify({ conclusion: "fit" })),
        params(exam.id),
      );
      expect(res.status).toBe(422);
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      expect(
        (await confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" }))
          .conclusion,
      ).toBe("fit");
    });

    it("SQL direto do app_runtime (examinador verificado) sem nota: ASO e confirmação recusados pelo banco", async () => {
      const { exam, preview } = await examWithPreview();
      expect(await errorOf(forgeSigned(exam.id, preview.id))).toEqual({
        code: "23514",
        constraint_name: "aso_signed_examiner_record",
      });
      const restricted = await restrictedExam();
      expect(await errorOf(forgeConclusion(restricted.id))).toEqual({
        code: "23514",
        constraint_name: "aso_conclusion_examiner_record",
      });
      // Controle: com a nota do examinador, o mesmo SQL entra.
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      expect(await errorOf(forgeSigned(exam.id, preview.id))).toBe("OK");
      await addClinicalNote(examiner, restricted.id, { content: NOTE });
      expect(await errorOf(forgeConclusion(restricted.id))).toBe("OK");
    });
  },
);
