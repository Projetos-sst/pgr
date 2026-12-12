/**
 * NOB-110 (auditoria 12/12, C-10): dispensas e revogações (e a data de desligamento, referência da
 * janela do Anexo II 4.1.1) entram na impressão digital v2 do ASO do fluxo A. Dispensa revogada
 * depois da assinatura não deixa o ASO disponibilizável (app e SQL direto); o documento e a impressão
 * gravada não mudam. ASO v1 (sem versão): dispensa ou revogação depois do registro bloqueia a
 * disponibilização pela regra legada. Em `6a9fffa6` a entrega seguia aceita depois da revogação:
 * as asserções abaixo falhariam ali. Dados fictícios.
 */
import type postgres from "postgres";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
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
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  putSignedAsoObject,
  removeDocumentObject,
} from "@/shared/integrations/storage/documents-storage";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  addProcedure,
  generateDocument,
  recordProcedureWaiver,
  revokeProcedureWaiver,
} from "@/shared/server/medicine/aso-core";
import { registerSignedAso } from "@/shared/server/medicine/aso-signed-core";
import { registerDelivery } from "@/shared/server/medicine/aso-delivery-core";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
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
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000d1";
const EXAMINER = "aaaaaaaa-0000-4000-8000-0000000000d2";

const pdf = (text = "ASO assinado fictício C-10") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });
const examinerFields = (previewDocumentId: string) => ({
  origin: "examiner",
  previewDocumentId,
  signatureMethod: "icp_brasil",
  verificationReference: "Verificador ITI, relatório fictício C-10",
  signerName: "Dr. Examinador Fictício",
  signerRegistration: "70002",
  signerUf: "MA",
  conclusion: "fit",
  signedOn: "2026-10-21",
});
(enabled ? describe : describe.skip)(
  "C-10: dispensas e revogações entram na impressão digital",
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
      (putSignedAsoObject as jest.Mock).mockResolvedValue(undefined);
      (removeDocumentObject as jest.Mock).mockResolvedValue(undefined);
      await seedPgrBase(admin);
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('examiner','e@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','examiner','collaborator')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
        (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '70001', 'physician', 'MA', '961', 'internal', 'active'),
        (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '70002', 'physician', 'MA', null, 'external', 'active')`;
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
      await approvePlan();
    });

    /** Plano aprovado com a proposta do seed (0281 e 0295 mantidos para o GES A). */
    const approvePlan = async () => {
      const plan = await createDraft(staff, I.companyA);
      for (const item of (await getPlan(staff, plan.id)).items)
        await decideItem(doctor, plan.id, item.id, {
          decision: "kept",
          periodicity: "Admissional, anual e demissional",
        });
      return approve(doctor, plan.id, { note: "Aprovação fictícia C-10." });
    };

    const examInput = {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1];

    const handOver = {
      kind: "made_available",
      method: "physical_copy",
      occurredAt: "2026-10-22T10:30",
      evidenceReference: "Entregue em mãos pela técnica fictícia",
    };
    const WAIVER_TEXT =
      "Audiometria de agosto aceita no demissional (NR-7 Anexo II, 4.1.1).";
    const forgeHandOver = (examId: string, signedId: string, sha: string) =>
      runtime
        .begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          await tx`insert into aso_deliveries (id, org_id, company_id, health_exam_id, employee_id, signed_document_id,
            document_sha256, kind, method, occurred_at, evidence_reference, recorded_by)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${examId}, ${I.employeeA}, ${signedId},
            ${sha}, 'made_available', 'physical_copy', now(), 'Entrega fictícia por SQL direto', 'staff')`;
        })
        .then(
          () => "OK",
          (e: { code?: string }) => e.code,
        );

    /** Demissional com a audiometria dispensada (Anexo II 4.1.1) e ASO do examinador assinado. */
    const waivedDismissal = async () => {
      const prior = await createHealthExam("org_a", {
        ...examInput,
        performedAt: "2026-08-25",
      });
      await addProcedure(staff, prior.id, { code: "0281", performedAt: "2026-08-25" });
      const exam = await createHealthExam("org_a", {
        ...examInput,
        examType: "dismissal",
      });
      // F2b (0110): o examinador registra o atendimento no prontuário (pré-requisito do fluxo A).
      await recordExaminerNote(admin, exam.id);
      const waiver = await recordProcedureWaiver(doctor, exam.id, {
        code: "0281",
        reasonCategory: "normative_exception",
        normativeRef: "nr7_anexo2_4_1_1_audiometria",
        justification: WAIVER_TEXT,
      });
      await addProcedure(examiner, exam.id, {
        code: "0295",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const preview = await generateDocument(staff, exam.id);
      const signed = await registerSignedAso(
        examiner,
        exam.id,
        examinerFields(preview.id),
        pdf(),
      );
      return { exam, waiver, signed };
    };
    const storedFingerprint = async (signedId: string) =>
      (
        await admin`select exam_fingerprint, exam_fingerprint_version from aso_signed_documents where id=${signedId}`
      )[0];

    it("dispensa revogada depois da assinatura: não disponibiliza (app e SQL); o documento não muda", async () => {
      await approvePlan();
      const { exam, waiver, signed } = await waivedDismissal();
      const before = await storedFingerprint(signed.id);
      expect(before.exam_fingerprint_version).toBe(2);
      await expect(
        registerDelivery(staff, exam.id, handOver, null),
      ).resolves.toMatchObject({
        kind: "made_available",
      });
      await revokeProcedureWaiver(doctor, exam.id, waiver.id, {
        justification: "Revogação fictícia: a audiometria anterior não serve.",
      });
      await expect(
        registerDelivery(staff, exam.id, handOver, null),
      ).rejects.toMatchObject({
        code: "VALIDATION",
      });
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("42501");
      expect(await storedFingerprint(signed.id)).toEqual(before);
    });

    it("data de desligamento alterada (referência da dispensa): não disponibiliza", async () => {
      await approvePlan();
      const { exam, signed } = await waivedDismissal();
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("OK");
      await admin`update employees set dismissal_date='2027-03-01' where id=${I.employeeA}`;
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("42501");
    });

    it("ASO v1 (sem versão): revogação depois do registro bloqueia pela regra legada, sem recálculo", async () => {
      await approvePlan();
      const { exam, waiver, signed } = await waivedDismissal();
      await admin`update aso_signed_documents set exam_fingerprint = public.aso_exam_intrinsic_fingerprint(org_id, health_exam_id), exam_fingerprint_version = null where id=${signed.id}`;
      const before = await storedFingerprint(signed.id);
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("OK");
      await revokeProcedureWaiver(doctor, exam.id, waiver.id, {
        justification: "Revogação fictícia: a audiometria anterior não serve.",
      });
      // A v1 não muda com a revogação; a regra legada da dispensa bloqueia.
      const [{ same }] =
        await admin`select exam_fingerprint = public.aso_exam_intrinsic_fingerprint(org_id, health_exam_id) as same from aso_signed_documents where id=${signed.id}`;
      expect(same).toBe(true);
      await expect(
        registerDelivery(staff, exam.id, handOver, null),
      ).rejects.toMatchObject({
        code: "VALIDATION",
      });
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("42501");
      expect(await storedFingerprint(signed.id)).toEqual(before);
    });
  },
);
