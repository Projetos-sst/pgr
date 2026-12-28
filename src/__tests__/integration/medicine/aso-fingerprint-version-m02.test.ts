/**
 * NOB-110 (auditoria 12/12, M-02): a impressão digital intrínseca do ASO do fluxo A não depende do
 * DateStyle nem do fuso da sessão; é versionada (v2 grava `exam_fingerprint_version = 2`) e os ASOs
 * com a v1 (até a 0106) são comparados pela regra deles, sem recálculo. Em `6a9fffa6` a v1 usava
 * `performed_at::text` e mudava com o DateStyle da sessão: as asserções de igualdade abaixo falhariam
 * ali. Dados fictícios.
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
import { addProcedure, generateDocument } from "@/shared/server/medicine/aso-core";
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

const pdf = (text = "ASO assinado fictício M-02") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });
const examinerFields = (previewDocumentId: string) => ({
  origin: "examiner",
  previewDocumentId,
  signatureMethod: "icp_brasil",
  verificationReference: "Verificador ITI, relatório fictício M-02",
  signerName: "Dr. Examinador Fictício",
  signerRegistration: "70002",
  signerUf: "MA",
  conclusion: "fit",
  signedOn: "2026-10-21",
});
(enabled ? describe : describe.skip)(
  "M-02: impressão digital versionada e independente da sessão",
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
      return approve(doctor, plan.id, { note: "Aprovação fictícia M-02." });
    };

    const examInput = {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1];

    /** Exame com 0281 previsto e realizado (normal) e prévia gerada. */
    const examWithPreview = async () => {
      const exam = await createHealthExam("org_a", examInput);
      // F2b (0110): o examinador registra o atendimento no prontuário (pré-requisito do fluxo A).
      await recordExaminerNote(admin, exam.id);
      const proc = await addProcedure(examiner, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const preview = await generateDocument(staff, exam.id);
      return { exam, proc, preview };
    };

    const handOver = {
      kind: "made_available",
      method: "physical_copy",
      occurredAt: "2026-10-22T10:30",
      evidenceReference: "Entregue em mãos pela técnica fictícia",
    };
    const signedAso = async () => {
      const { exam, preview } = await examWithPreview();
      const signed = await registerSignedAso(
        examiner,
        exam.id,
        examinerFields(preview.id),
        pdf(),
      );
      return { exam, signed };
    };
    /** Sessão do app_runtime com DateStyle e fuso diferentes do padrão. */
    const oddSession = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
        await tx`set local datestyle = 'SQL, DMY'`;
        await tx`set local timezone = 'America/Sao_Paulo'`;
        return fn(tx);
      });
    const forgeHandOver = (examId: string, signedId: string, sha: string) =>
      oddSession(
        (
          tx,
        ) => tx`insert into aso_deliveries (id, org_id, company_id, health_exam_id, employee_id, signed_document_id,
          document_sha256, kind, method, occurred_at, evidence_reference, recorded_by)
        values (gen_random_uuid(), 'org_a', ${I.companyA}, ${examId}, ${I.employeeA}, ${signedId},
          ${sha}, 'made_available', 'physical_copy', now(), 'Entrega fictícia por SQL direto', 'staff')`,
      ).then(
        () => "OK",
        (e: { code?: string }) => e.code,
      );

    it("registro grava a v2 com a versão; DateStyle e fuso da sessão não mudam v1 nem v2", async () => {
      await approvePlan();
      const { exam, signed } = await signedAso();
      const [row] =
        await admin`select exam_fingerprint, exam_fingerprint_version from aso_signed_documents where id=${signed.id}`;
      const [iso] =
        await admin`select public.aso_exam_intrinsic_fingerprint_v2('org_a', ${exam.id}) as v2, public.aso_exam_intrinsic_fingerprint('org_a', ${exam.id}) as v1`;
      expect(row).toEqual({ exam_fingerprint: iso.v2, exam_fingerprint_version: 2 });
      const odd = await oddSession(
        (tx) =>
          tx`select public.aso_exam_intrinsic_fingerprint_v2('org_a', ${exam.id}) as v2, public.aso_exam_intrinsic_fingerprint('org_a', ${exam.id}) as v1, current_setting('datestyle') as ds, ${"2026-10-20"}::date::text as shown`,
      );
      // A sessão está mesmo em outro DateStyle (a data sai dd/mm/aaaa) e as impressões não mudam.
      expect(odd[0].ds).toBe("SQL, DMY");
      expect(odd[0].shown).toBe("20/10/2026");
      expect({ v1: odd[0].v1, v2: odd[0].v2 }).toEqual({ v1: iso.v1, v2: iso.v2 });
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("OK");
    });

    it("legado v1 (versão NULL): comparado pela regra v1, sem recálculo; mudança no exame bloqueia", async () => {
      await approvePlan();
      const { exam, signed } = await signedAso();
      // Simula a linha da 0106: impressão v1 gravada, sem versão.
      await admin`update aso_signed_documents set exam_fingerprint = public.aso_exam_intrinsic_fingerprint(org_id, health_exam_id), exam_fingerprint_version = null where id=${signed.id}`;
      const [before] =
        await admin`select exam_fingerprint from aso_signed_documents where id=${signed.id}`;
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("OK");
      await expect(
        registerDelivery(staff, exam.id, handOver, null),
      ).resolves.toMatchObject({
        kind: "made_available",
      });
      await admin`update health_exams set performed_at='2026-10-18' where id=${exam.id}`;
      await expect(
        registerDelivery(staff, exam.id, handOver, null),
      ).rejects.toMatchObject({
        code: "VALIDATION",
      });
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("42501");
      const [after] =
        await admin`select exam_fingerprint, exam_fingerprint_version from aso_signed_documents where id=${signed.id}`;
      expect(after).toEqual({
        exam_fingerprint: before.exam_fingerprint,
        exam_fingerprint_version: null,
      });
    });

    it("legado sem impressão (anterior à 0106 sem preenchimento): nada muda", async () => {
      await approvePlan();
      const { exam, signed } = await signedAso();
      await admin`update aso_signed_documents set exam_fingerprint = null, exam_fingerprint_version = null where id=${signed.id}`;
      expect(await forgeHandOver(exam.id, signed.id, signed.fileSha256)).toBe("OK");
    });

    it("versão gravada pelo cliente é ignorada: o banco grava a v2", async () => {
      await approvePlan();
      const { exam, preview } = await examWithPreview();
      await runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'examiner', true)`;
        await tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin,
          preview_document_id, signature_method, verification_reference, signer_name, signer_registration, signer_uf,
          conclusion, signed_on, storage_path, file_sha256, size_bytes, registered_by, exam_fingerprint, exam_fingerprint_version)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${exam.id}, 'examiner', ${preview.id}, 'icp_brasil',
            'Verificador ITI, relatório fictício M-02', 'Dr. Examinador Fictício', '70002', 'MA', 'fit',
            '2026-10-21', ${"org_a/m02/" + Math.random()}, ${"a".repeat(64)}, 10, 'examiner', 'forjado', null)`;
      });
      const [row] =
        await admin`select exam_fingerprint = public.aso_exam_intrinsic_fingerprint_v2(org_id, health_exam_id) as ok, exam_fingerprint_version as v from aso_signed_documents where health_exam_id=${exam.id}`;
      expect(row).toEqual({ ok: true, v: 2 });
    });
  },
);
