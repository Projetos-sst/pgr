/**
 * NOB-110 (auditoria 12/12, C-09): backstop do fluxo A no banco. O SQL direto do app_runtime não
 * grava prévia, confirmação do examinador nem ASO assinado pelo examinador sem exame clínico
 * presencial, sem médico examinador (profissão médico) ou com resultado pendente; o ASO assinado
 * pelo examinador exige a última prévia, a mesma conclusão da prévia e a conclusão do profissional
 * competente (aptidão registrada ou confirmação do examinador atual). Em `6a9fffa6` as policies só
 * conferiam autoria e vínculo: as inserções recusadas abaixo eram aceitas. Dados fictícios.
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
const PSYCHOLOGIST = "aaaaaaaa-0000-4000-8000-0000000000d3";

(enabled ? describe : describe.skip)(
  "C-09: backstop do fluxo A no banco (SQL direto do app_runtime)",
  () => {
    let admin: ReturnType<typeof postgres>;
    let writer: ReturnType<typeof postgres>;
    const originalEnv = { ...process.env };
    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
      writer = (await import("postgres")).default(
        process.env.INTEGRATION_APP_RUNTIME_URL!,
        {
          max: 1,
          prepare: false,
        },
      );
    });
    afterAll(async () => {
      process.env = originalEnv;
      await writer?.end({ timeout: 5 });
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
        (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '70002', 'physician', 'MA', null, 'external', 'active'),
        (${PSYCHOLOGIST}, 'org_a', 'Psicóloga Fictícia', '06001', 'psychologist', 'MA', null, 'external', 'active')`;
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
      return approve(doctor, plan.id, { note: "Aprovação fictícia C-09." });
    };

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

    let runtime: ReturnType<typeof postgres>;
    beforeAll(async () => {
      runtime = (await import("postgres")).default(
        process.env.INTEGRATION_APP_RUNTIME_URL!,
        {
          max: 1,
          prepare: false,
        },
      );
    });
    afterAll(async () => {
      await runtime?.end({ timeout: 5 });
    });

    const as = <T>(actor: string, fn: (tx: postgres.TransactionSql) => Promise<T>) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      });
    const forgeSigned = (examId: string, previewId: string, conclusion: string) =>
      as(
        "examiner",
        (
          tx,
        ) => tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin,
        preview_document_id, signature_method, verification_reference, signer_name, signer_registration, signer_uf,
        conclusion, signed_on, storage_path, file_sha256, size_bytes, registered_by)
        values (gen_random_uuid(), 'org_a', ${I.companyA}, ${examId}, 'examiner', ${previewId}, 'icp_brasil',
          'Verificador ITI, relatório fictício C-09', 'Dr. Examinador Fictício', '70002', 'MA', ${conclusion},
          '2026-10-21', ${"org_a/c09/" + Math.random()}, ${"c".repeat(64)}, 10, 'examiner')`,
      );
    const forgePreview = (examId: string, version: number, result = "fit") =>
      as(
        "staff",
        (
          tx,
        ) => tx`insert into aso_documents (org_id, company_id, health_exam_id, version, content, content_sha256, generated_by)
        values ('org_a', ${I.companyA}, ${examId}, ${version}, ${tx.json({ conclusion: { result } })}, ${"d".repeat(64)}, 'staff')`,
      );
    const forgeConclusion = (examId: string, conclusion = "fit") =>
      as(
        "examiner",
        (
          tx,
        ) => tx`insert into aso_examiner_conclusions (org_id, company_id, health_exam_id, conclusion,
        recorded_aptitude, examiner_medico_id, confirmed_by)
        values ('org_a', ${I.companyA}, ${examId}, ${conclusion}, 'fit_with_restrictions', ${EXAMINER}, 'examiner')`,
      );
    const refused = { code: "23514", constraint_name: "aso_examiner_prerequisites" };
    const errorOf = (p: Promise<unknown>) =>
      p.then(
        () => "OK",
        (e: { code?: string; constraint_name?: string }) => ({
          code: e.code,
          constraint_name: e.constraint_name,
        }),
      );

    it("controle: prévia do app, mesma conclusão e examinador verificado: o SQL direto entra", async () => {
      await approvePlan();
      const { exam, preview } = await examWithPreview();
      expect(await errorOf(forgeSigned(exam.id, preview.id, "fit"))).toBe("OK");
    });

    it("exame clínico remoto ou sem modalidade: prévia, confirmação e ASO do examinador recusados", async () => {
      await approvePlan();
      const { exam, preview } = await examWithPreview();
      await admin`update health_exams set clinical_exam_modality='remote' where id=${exam.id}`;
      expect(await errorOf(forgeSigned(exam.id, preview.id, "fit"))).toEqual(refused);
      expect(await errorOf(forgePreview(exam.id, 2))).toEqual(refused);
      await admin`update health_exams set clinical_exam_modality=null where id=${exam.id}`;
      expect(await errorOf(forgeSigned(exam.id, preview.id, "fit"))).toEqual(refused);
      const restricted = await createHealthExam("org_a", {
        ...examInput,
        aptitude: "fit_with_restrictions",
        clinicalExamModality: "remote",
        performedAt: "2026-10-21",
      } as typeof examInput);
      expect(await errorOf(forgeConclusion(restricted.id))).toEqual(refused);
    });

    it("examinador sem profissão médico (legado): prévia recusada pelo banco", async () => {
      await approvePlan();
      const exam = await createHealthExam("org_a", examInput);
      await admin`update health_exams set doctor_id=${PSYCHOLOGIST} where id=${exam.id}`;
      expect(await errorOf(forgePreview(exam.id, 1))).toEqual(refused);
    });

    it("prévia que não é a última, conclusão diferente da prévia ou da aptidão: recusados", async () => {
      await approvePlan();
      const { exam, preview } = await examWithPreview();
      const newer = await generateDocument(staff, exam.id);
      expect(await errorOf(forgeSigned(exam.id, preview.id, "fit"))).toEqual(refused);
      expect(await errorOf(forgeSigned(exam.id, newer.id, "unfit"))).toEqual(refused);
      // Prévia forjada (pelo owner) com "inapto" para exame "apto": a conclusão não é a aptidão.
      const [forged] =
        await admin`insert into aso_documents (org_id, company_id, health_exam_id, version, content, content_sha256, generated_by)
          values ('org_a', ${I.companyA}, ${exam.id}, 3, ${admin.json({ conclusion: { result: "unfit" } })}, ${"e".repeat(64)}, 'staff') returning id`;
      expect(await errorOf(forgeSigned(exam.id, forged.id, "unfit"))).toEqual(refused);
    });

    it("apto com restrição: só a conclusão confirmada pelo examinador atual", async () => {
      await approvePlan();
      const exam = await createHealthExam("org_a", {
        ...examInput,
        aptitude: "fit_with_restrictions",
      } as typeof examInput);
      await recordExaminerNote(admin, exam.id);
      await addProcedure(examiner, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const [preview] =
        await admin`insert into aso_documents (org_id, company_id, health_exam_id, version, content, content_sha256, generated_by)
          values ('org_a', ${I.companyA}, ${exam.id}, 1, ${admin.json({ conclusion: { result: "fit" } })}, ${"f".repeat(64)}, 'staff') returning id`;
      // Sem confirmação do examinador: recusado.
      expect(await errorOf(forgeSigned(exam.id, preview.id, "fit"))).toEqual(refused);
      // Confirmou "inapto": "apto" continua recusado.
      expect(await errorOf(forgeConclusion(exam.id, "unfit"))).toBe("OK");
      expect(await errorOf(forgeSigned(exam.id, preview.id, "fit"))).toEqual(refused);
      // Confirmou "apto" depois: a mais recente vale.
      expect(await errorOf(forgeConclusion(exam.id, "fit"))).toBe("OK");
      expect(await errorOf(forgeSigned(exam.id, preview.id, "fit"))).toBe("OK");
    });
  },
);
