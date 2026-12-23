/**
 * NOB-110 (auditoria 12/12, C-02): decisão de produto (resposta do médico do PCMSO: "o ASO fica
 * pendente até o exame ser realizado") — QUALQUER complementar registrado ou aproveitado com
 * resultado pendente bloqueia prévia, confirmação do examinador, registro, disponibilização e
 * S-2220, previsto ou não, com ou sem plano aprovado; o banco recusa também o SQL direto do
 * app_runtime. Em `6a9fffa6` o complementar FORA do plano com resultado pendente não bloqueava
 * (prévia, registro e entrega aceitos): as asserções abaixo falhariam ali. Dados fictícios.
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
  setProcedureResultStatus,
} from "@/shared/server/medicine/aso-core";
import { registerSignedAso } from "@/shared/server/medicine/aso-signed-core";
import { registerDelivery } from "@/shared/server/medicine/aso-delivery-core";
import { confirmExaminerConclusion } from "@/shared/server/medicine/aso-core";
import { generateS2220FromSignedAso } from "@/shared/server/esocial/s2220-core";
import { POST as POST_PREVIEW } from "@/app/api/v1/health-exams/[id]/aso-documents/route";
import { NextRequest } from "next/server";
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

const pdf = (text = "ASO assinado fictício C-02") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });
const examinerFields = (previewDocumentId: string) => ({
  origin: "examiner",
  previewDocumentId,
  signatureMethod: "icp_brasil",
  verificationReference: "Verificador ITI, relatório fictício C-02",
  signerName: "Dr. Examinador Fictício",
  signerRegistration: "70002",
  signerUf: "MA",
  conclusion: "fit",
  signedOn: "2026-10-21",
});
const settle = <T>(p: Promise<T>) =>
  p.then(
    (value) => ({ ok: true as const, value }),
    (e: { code?: string; message?: string }) => ({
      ok: false as const,
      code: e.code,
      message: e.message,
    }),
  );

(enabled ? describe : describe.skip)(
  "C-02: resultado pendente registrado deixa o ASO pendente",
  () => {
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
    });

    /** Plano aprovado com a proposta do seed (0281 e 0295 mantidos para o GES A). */
    const approvePlan = async () => {
      const plan = await createDraft(staff, I.companyA);
      for (const item of (await getPlan(staff, plan.id)).items)
        await decideItem(doctor, plan.id, item.id, {
          decision: "kept",
          periodicity: "Admissional, anual e demissional",
        });
      return approve(doctor, plan.id, { note: "Aprovação fictícia C-02." });
    };

    const examInput = {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1];

    /** Exame com 0281 previsto e realizado (normal) e o hemograma 0693 fora do plano. */
    const examWithHemogram = async (
      resultStatus: "pending" | "available",
      over: Partial<typeof examInput> = {},
    ) => {
      const exam = await createHealthExam("org_a", { ...examInput, ...over });
      // F2b (0110): o examinador registra o atendimento no prontuário (pré-requisito do fluxo A).
      await recordExaminerNote(admin, exam.id);
      await addProcedure(examiner, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const hemogram = await addProcedure(examiner, exam.id, {
        code: "0693",
        performedAt: "2026-10-19",
        resultStatus,
        ...(resultStatus === "available" ? { resultInterpretation: "normal" } : {}),
      });
      return { exam, hemogram };
    };

    const settleCode = async (p: Promise<unknown>) => {
      const r = await settle(p);
      return r.ok ? "OK" : r.code;
    };

    it("fora do plano aprovado: prévia recusada (Server Action e REST 422)", async () => {
      await approvePlan();
      const { exam } = await examWithHemogram("pending");
      const outcome = await settle(generateDocument(staff, exam.id));
      expect(outcome).toMatchObject({ ok: false, code: "VALIDATION" });
      expect((outcome as { message?: string }).message).toMatch(/resultado pendente/);
      const res = await POST_PREVIEW(
        new NextRequest(`http://localhost/api/v1/health-exams/${exam.id}/aso-documents`, {
          method: "POST",
          headers: {
            "x-dev-role": "owner",
            "x-dev-tenant": "org_a",
            "x-dev-user": "staff",
          },
        }),
        { params: Promise.resolve({ id: exam.id }) },
      );
      expect(res.status).toBe(422);
      expect(
        await admin`select id from aso_documents where health_exam_id=${exam.id}`,
      ).toHaveLength(0);
    });

    it("sem plano aprovado: prévia recusada", async () => {
      const { exam } = await examWithHemogram("pending");
      expect(await settleCode(generateDocument(staff, exam.id))).toBe("VALIDATION");
    });

    it("pendente marcado depois da prévia: registro do ASO assinado recusado", async () => {
      await approvePlan();
      const { exam, hemogram } = await examWithHemogram("available");
      const preview = await generateDocument(staff, exam.id);
      await setProcedureResultStatus(staff, exam.id, hemogram.id, {
        resultStatus: "pending",
      });
      const outcome = await settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      expect(outcome).toMatchObject({ ok: false, code: "VALIDATION" });
      expect((outcome as { message?: string }).message).toMatch(/resultado pendente/);
      expect(
        await admin`select id from aso_signed_documents where health_exam_id=${exam.id}`,
      ).toHaveLength(0);
    });

    it("confirmação de apto/inapto do examinador recusada com resultado pendente", async () => {
      await approvePlan();
      const { exam } = await examWithHemogram("pending", {
        aptitude: "fit_with_restrictions",
      } as Partial<typeof examInput>);
      expect(
        await settleCode(
          confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" }),
        ),
      ).toBe("VALIDATION");
      expect(
        await admin`select id from aso_examiner_conclusions where health_exam_id=${exam.id}`,
      ).toHaveLength(0);
    });

    it("ASO assinado e resultado marcado pendente depois: não disponibiliza nem gera S-2220; o pedido de via física é registrado", async () => {
      await approvePlan();
      const { exam, hemogram } = await examWithHemogram("available");
      const preview = await generateDocument(staff, exam.id);
      const signed = await registerSignedAso(
        examiner,
        exam.id,
        examinerFields(preview.id),
        pdf(),
      );
      await setProcedureResultStatus(staff, exam.id, hemogram.id, {
        resultStatus: "pending",
      });
      const delivery = {
        method: "physical_copy",
        occurredAt: "2026-10-22T10:30",
        evidenceReference: "Entregue em mãos pela técnica fictícia",
      };
      expect(
        await settleCode(
          registerDelivery(staff, exam.id, { ...delivery, kind: "made_available" }, null),
        ),
      ).toBe("VALIDATION");
      const s2220 = await generateS2220FromSignedAso(staff, exam.id, signed.id, {}).catch(
        (e: { code?: string; fields?: Record<string, string> }) => e,
      );
      expect(s2220).toMatchObject({ code: "VALIDATION" });
      expect(Object.keys((s2220 as { fields: Record<string, string> }).fields)).toContain(
        "aso.result_pending",
      );
      const copy = await registerDelivery(
        staff,
        exam.id,
        { kind: "physical_copy_requested", occurredAt: "2026-10-22T10:30" },
        null,
      );
      expect(copy).toMatchObject({ kind: "physical_copy_requested" });
    });

    it("SQL direto do app_runtime: confirmação do examinador com resultado pendente recusada pelo banco; controle entra", async () => {
      await approvePlan();
      const runtime = (await import("postgres")).default(
        process.env.INTEGRATION_APP_RUNTIME_URL!,
        { max: 1, prepare: false },
      );
      try {
        const insert = (examId: string) =>
          runtime.begin(async (tx) => {
            await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'examiner', true)`;
            await tx`insert into aso_examiner_conclusions (org_id, company_id, health_exam_id, conclusion, recorded_aptitude, examiner_medico_id, confirmed_by)
              values ('org_a', ${I.companyA}, ${examId}, 'fit', 'fit_with_restrictions', ${EXAMINER}, 'examiner')`;
          });
        const restricted = { aptitude: "fit_with_restrictions" } as Partial<
          typeof examInput
        >;
        const { exam } = await examWithHemogram("pending", restricted);
        const refused = await insert(exam.id).catch(
          (e: { code?: string; constraint_name?: string }) => e,
        );
        expect(refused).toMatchObject({
          code: "23514",
          constraint_name: "aso_examiner_prerequisites",
        });
        const control = await examWithHemogram("available", {
          ...restricted,
          performedAt: "2026-10-21",
        } as Partial<typeof examInput>);
        await insert(control.exam.id);
        expect(
          await admin`select id from aso_examiner_conclusions where health_exam_id=${control.exam.id}`,
        ).toHaveLength(1);
      } finally {
        await runtime.end({ timeout: 5 });
      }
    });
  },
);
