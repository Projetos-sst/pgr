/**
 * NOB-110 (auditoria 12/12, C-01/Q-01): corrida no registro do ASO assinado do fluxo A. Regressão
 * permanente da reprodução R-01: a composição é montada fora da transação; o registro relê o
 * carimbo dos fatos com o escopo travado e recusa se o exame mudou entre a leitura e a gravação —
 * inclusive durante o envio do arquivo. Em `6a9fffa6` (antes da correção) as variantes (a) e (b)
 * eram ACEITAS, com a impressão digital do estado novo e a entrega liberada (R-01 provou); as
 * asserções abaixo falhariam naquele código. Os controles continuam. Dados fictícios.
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
import {
  createHealthExam,
  updateHealthExam,
} from "@/shared/db/repositories/health-exams";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  addProcedure,
  generateDocument,
  removeProcedure,
  setProcedureResultStatus,
} from "@/shared/server/medicine/aso-core";
import { registerSignedAso } from "@/shared/server/medicine/aso-signed-core";
import { ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE } from "@/shared/domains/medicine/aso-signed";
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
const OTHER_GES = "11111111-1111-4111-8111-1111111111d9";

const pdf = (text = "ASO assinado fictício C-01") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });
const examinerFields = (previewDocumentId: string) => ({
  origin: "examiner",
  previewDocumentId,
  signatureMethod: "icp_brasil",
  verificationReference: "Verificador ITI, relatório fictício C-01",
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
  "C-01: registro do ASO do fluxo A recusa exame alterado durante o envio",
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
      return approve(doctor, plan.id, { note: "Aprovação fictícia C-01." });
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

    const signedRows = (examId: string) =>
      admin`select id from aso_signed_documents where health_exam_id=${examId}`;

    /** A recusa do registro e a compensação do arquivo enviado. */
    const expectRefusedAndCompensated = async (
      examId: string,
      outcome: Awaited<ReturnType<typeof settle>>,
    ) => {
      expect(outcome).toMatchObject({
        ok: false,
        code: "VALIDATION",
        message: ASO_EXAM_CHANGED_DURING_WRITE_MESSAGE,
      });
      expect(await signedRows(examId)).toHaveLength(0);
      const uploaded = (putSignedAsoObject as jest.Mock).mock.calls[0][0];
      expect(removeDocumentObject).toHaveBeenCalledWith(uploaded);
    };

    it("(a) complementar previsto marcado 'resultado pendente' durante o envio: recusado", async () => {
      const { exam, proc, preview } = await examWithPreview();
      (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
        await setProcedureResultStatus(staff, exam.id, proc.id, {
          resultStatus: "pending",
        });
      });
      const outcome = await settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      await expectRefusedAndCompensated(exam.id, outcome);
    });

    it("(b) complementar previsto excluído durante o envio: recusado", async () => {
      const { exam, proc, preview } = await examWithPreview();
      (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
        // NOB-110 (F2a, D2.7): complementar com resultado é prontuário e não sai; para excluir
        // durante o envio, o resultado volta antes a pendente (os dois atos são a edição concorrente).
        await setProcedureResultStatus(staff, exam.id, proc.id, {
          resultStatus: "pending",
        });
        await removeProcedure(staff, exam.id, proc.id);
      });
      const outcome = await settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      await expectRefusedAndCompensated(exam.id, outcome);
    });

    it("conclusão (aptidão) alterada durante o envio: recusado", async () => {
      const { exam, preview } = await examWithPreview();
      (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
        await updateHealthExam("org_a", exam.id, { ...examInput, aptitude: "unfit" });
      });
      const outcome = await settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      await expectRefusedAndCompensated(exam.id, outcome);
    });

    it("plano novo aprovado durante o envio: recusado (plano aplicável é fato do registro)", async () => {
      const { exam, preview } = await examWithPreview();
      (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
        await approvePlan();
      });
      const outcome = await settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      await expectRefusedAndCompensated(exam.id, outcome);
    });

    it("GES do trabalhador trocado durante o envio: recusado", async () => {
      await admin`insert into ges (id, org_id, company_id, work_unit_id, name) values (${OTHER_GES}, 'org_a', ${I.companyA}, ${I.workUnitA}, 'GES Outro Fictício')`;
      const { exam, preview } = await examWithPreview();
      (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
        await admin`update employees set ges_id=${OTHER_GES} where id=${I.employeeA}`;
      });
      const outcome = await settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      await expectRefusedAndCompensated(exam.id, outcome);
    });

    it("falha na remoção do arquivo: o erro do registro segue e o log não leva dado clínico", async () => {
      const { exam, proc, preview } = await examWithPreview();
      (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
        await setProcedureResultStatus(staff, exam.id, proc.id, {
          resultStatus: "pending",
        });
      });
      (removeDocumentObject as jest.Mock).mockRejectedValueOnce(
        new Error("storage offline"),
      );
      const logged = jest.spyOn(console, "error").mockImplementation(() => {});
      try {
        const outcome = await settle(
          registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
        );
        expect(outcome).toMatchObject({ ok: false, code: "VALIDATION" });
        const lines = logged.mock.calls.map((c) => String(c[0]));
        const line = lines.find((l) =>
          l.includes("medicine.aso_signed.upload_compensation"),
        );
        expect(line).toBeDefined();
        const entry = JSON.parse(line!);
        expect(entry).toMatchObject({
          level: "error",
          reason: "storage_remove_failed",
          orgId: "org_a",
        });
        // Nada clínico: nem procedimento, nem resultado, nem trabalhador.
        expect(line).not.toMatch(/0281|pending|pendente|Func A|123\.?456/);
      } finally {
        logged.mockRestore();
      }
    });

    it("concorrência real: escrita aberta no exame faz o registro esperar e depois recusar", async () => {
      const { exam, proc, preview } = await examWithPreview();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      // Outra conexão (como `setExamProcedureResult`): trava o exame (FOR SHARE), muda o
      // complementar e só confirma depois que o registro estiver esperando a trava.
      const concurrent = writer.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
        await tx`select id from health_exams where id=${exam.id} for share`;
        await tx`update health_exam_procedures set result_status='pending', result_interpretation=null where id=${proc.id}`;
        await gate;
      });
      const registering = settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      for (let i = 0; i < 100; i++) {
        const [{ n }] =
          await admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
        if (n > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      const [{ waiting }] =
        await admin`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
      expect(waiting).toBeGreaterThan(0);
      release();
      await concurrent;
      await expectRefusedAndCompensated(exam.id, await registering);
    });

    it("controle: mesma mudança ANTES do registro é recusada pela pendência; sem mudança, registra", async () => {
      const { exam, proc, preview } = await examWithPreview();
      const ok = await settle(
        registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()),
      );
      expect(ok).toMatchObject({ ok: true });
      expect(removeDocumentObject).not.toHaveBeenCalled();

      const other = await createHealthExam("org_a", {
        ...examInput,
        performedAt: "2026-10-23",
      });
      await recordExaminerNote(admin, other.id);
      const otherProc = await addProcedure(examiner, other.id, {
        code: "0281",
        performedAt: "2026-10-22",
        resultInterpretation: "normal",
      });
      const otherPreview = await generateDocument(staff, other.id);
      await setProcedureResultStatus(staff, other.id, otherProc.id, {
        resultStatus: "pending",
      });
      const refused = await settle(
        registerSignedAso(
          examiner,
          other.id,
          { ...examinerFields(otherPreview.id), signedOn: "2026-10-23" },
          pdf(),
        ),
      );
      expect(refused).toMatchObject({ ok: false, code: "VALIDATION" });
      expect((refused as { message?: string }).message).toMatch(/resultado pendente/);
      expect(proc.id).toBeDefined();
    });
  },
);
