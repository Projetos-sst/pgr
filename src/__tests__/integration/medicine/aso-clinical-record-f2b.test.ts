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
import { annulHealthExam, createHealthExam } from "@/shared/db/repositories/health-exams";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  addProcedure,
  confirmExaminerConclusion,
  generateDocument,
  getAsoReadiness,
} from "@/shared/server/medicine/aso-core";
import {
  listSignedAsos,
  registerSignedAso,
} from "@/shared/server/medicine/aso-signed-core";
import {
  addClinicalNote,
  getExaminerClinicalRecord,
  readClinicalRecord,
} from "@/shared/server/medicine/clinical-record-core";
import { getClinicalRecordStatusAction } from "@/shared/server/actions/medicine/clinical-record";
import {
  confirmExaminerConclusionAction,
  registerSignedAsoAction,
} from "@/shared/server/actions/medicine/aso";
import { POST as REGISTER } from "@/app/api/v1/health-exams/[id]/signed-asos/route";
import { POST as CONFIRM } from "@/app/api/v1/health-exams/[id]/examiner-conclusions/route";
import { GET as RECORD_STATUS } from "@/app/api/v1/health-exams/[id]/clinical-record-status/route";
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
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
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
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('examiner','e@example.test'),('client','c@example.test'),('owner-b','ob@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','examiner','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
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

    it("prévia: só aviso na conferência; a nota do examinador tira o aviso e não muda a prévia", async () => {
      const { exam, preview } = await examWithPreview();
      const code = "examiner_clinical_record_missing";
      const before = (await getAsoReadiness(staff, exam.id)).items;
      expect(before.find((i) => i.code === code)).toMatchObject({ severity: "warning" });
      expect(before.some((i) => i.severity === "blocking")).toBe(false);
      const [stored] =
        await admin`select content from aso_documents where id=${preview.id}`;
      expect(JSON.stringify(stored.content)).not.toContain(code);
      await addClinicalNote(doctor, exam.id, {
        content: "Nota fictícia da coordenadora.",
      });
      expect(
        (await getAsoReadiness(staff, exam.id)).items.some((i) => i.code === code),
      ).toBe(true);
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      expect(
        (await getAsoReadiness(staff, exam.id)).items.some((i) => i.code === code),
      ).toBe(false);
      // A prévia gerada antes da nota continua a composição atual: o ASO é registrado com ela.
      expect(
        (await registerSignedAso(examiner, exam.id, examinerFields(preview.id), pdf()))
          .clinicalRecordStatus,
      ).toBe("present");
    });

    it("situação para a equipe: owner lê presente/ausente sem conteúdo (núcleo, Action e REST); cliente 403; outro tenant 404", async () => {
      const exam = await createHealthExam("org_a", examInput);
      expect(await getExaminerClinicalRecord(owner, exam.id)).toEqual({
        examinerRecord: "missing",
        firstRecordedAt: null,
        examinerAssigned: true,
      });
      // Nota só da coordenadora: continua ausente.
      await addClinicalNote(doctor, exam.id, {
        content: "Nota fictícia da coordenadora.",
      });
      expect((await getExaminerClinicalRecord(staff, exam.id)).examinerRecord).toBe(
        "missing",
      );
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      const status = await getExaminerClinicalRecord(owner, exam.id);
      expect(status).toMatchObject({ examinerRecord: "present", examinerAssigned: true });
      expect(Date.parse(status.firstRecordedAt!)).not.toBeNaN();
      (requireOfficeStaff as jest.Mock).mockResolvedValue(owner);
      const action = await getClinicalRecordStatusAction(exam.id);
      expect(action).toMatchObject({ ok: true, data: { examinerRecord: "present" } });
      expect(JSON.stringify(action)).not.toContain("EXEMPLO-PRONTUARIO");
      // O owner continua sem abrir o prontuário (a situação não é acesso ao conteúdo).
      await expect(readClinicalRecord(owner, exam.id)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      const ok = await RECORD_STATUS(restReq(owner), params(exam.id));
      expect(ok.status).toBe(200);
      const body = await ok.json();
      expect(body).toMatchObject({ examinerRecord: "present", examinerAssigned: true });
      expect(JSON.stringify(body)).not.toContain("EXEMPLO-PRONTUARIO");
      expect((await RECORD_STATUS(restReq(client), params(exam.id))).status).toBe(403);
      expect((await RECORD_STATUS(restReq(ownerB), params(exam.id))).status).toBe(404);
      await expect(getExaminerClinicalRecord(ownerB, exam.id)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      // A consulta à situação não entra na trilha de acesso ao prontuário.
      const [{ n }] =
        await admin`select count(*)::int as n from clinical_record_access_events where health_exam_id=${exam.id} and actor_user_id='owner'`;
      expect(n).toBe(0);
    });

    it("health_exam_examiner_note_at: outro tenant ou sessão sem tenant → 42501; só a data, do tenant", async () => {
      const exam = await createHealthExam("org_a", examInput);
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      const call = (org: string | null, pOrg: string) =>
        runtime
          .begin(async (tx) => {
            if (org !== null)
              await tx`select set_config('app.current_org', ${org}, true)`;
            const [row] =
              await tx`select public.health_exam_examiner_note_at(${pOrg}, ${exam.id}::uuid) as at`;
            return row.at as Date | null;
          })
          .then(
            (at) => ({ at }),
            (e: { code?: string }) => e.code,
          );
      expect(await call("org_b", "org_a")).toBe("42501");
      expect(await call(null, "org_a")).toBe("42501");
      expect(await call("", "org_a")).toBe("42501");
      const own = await call("org_a", "org_a");
      expect(own).toMatchObject({ at: expect.any(Date) });
      // Sessão do org_b perguntando pelo próprio tenant: o exame do org_a não existe ali.
      expect(await call("org_b", "org_b")).toEqual({ at: null });
    });

    it("outro médico que não o examinador, papel cliente e outro tenant: recusas de autorização, não de registro", async () => {
      const { exam, preview } = await examWithPreview();
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      // Coordenadora (verificada) não registra o ASO do examinador, nem com a nota dele.
      await expect(
        registerSignedAso(
          doctor,
          exam.id,
          {
            ...examinerFields(preview.id),
            signerName: "Dra. Coordenadora Fictícia",
            signerRegistration: "71001",
          },
          pdf(),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      // SQL direto da coordenadora: a RLS responde 42501 (o gatilho não antecipa a pendência).
      const sqlAsCoordinator = await errorOf(
        as(
          "doctor",
          (
            tx,
          ) => tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin,
          preview_document_id, signature_method, verification_reference, signer_name, signer_registration, signer_uf,
          conclusion, signed_on, storage_path, file_sha256, size_bytes, registered_by)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${exam.id}, 'examiner', ${preview.id}, 'icp_brasil',
            'Relatório fictício', 'Dra. Coordenadora Fictícia', '71001', 'MA', 'fit',
            '2026-10-21', ${"org_a/f2b/" + Math.random()}, ${"c".repeat(64)}, 10, 'doctor')`,
        ),
      );
      expect(sqlAsCoordinator).toMatchObject({ code: "42501" });
      // Cliente: portão do escritório (REST).
      const res = await REGISTER(
        restReq(client, "POST", formOf(examinerFields(preview.id))),
        params(exam.id),
      );
      expect(res.status).toBe(403);
      // Outro tenant: o exame não existe para ele.
      const other = await REGISTER(
        restReq(ownerB, "POST", formOf(examinerFields(preview.id))),
        params(exam.id),
      );
      expect(other.status).toBe(404);
      // SQL direto com a sessão do org_b gravando no org_a: a RLS recusa.
      const crossTenant = await errorOf(
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_b', true), set_config('app.current_actor', 'examiner', true)`;
          return tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin,
            preview_document_id, signature_method, verification_reference, signer_name, signer_registration, signer_uf,
            conclusion, signed_on, storage_path, file_sha256, size_bytes, registered_by)
            values (gen_random_uuid(), 'org_a', ${I.companyA}, ${exam.id}, 'examiner', ${preview.id}, 'icp_brasil',
              'Relatório fictício', 'Dr. Examinador Fictício', '71002', 'MA', 'fit',
              '2026-10-21', ${"org_a/f2b/" + Math.random()}, ${"c".repeat(64)}, 10, 'examiner')`;
        }),
      );
      expect(crossTenant).toMatchObject({ code: "42501" });
      const [{ n }] =
        await admin`select count(*)::int as n from aso_signed_documents where health_exam_id=${exam.id}`;
      expect(n).toBe(0);
    });

    it("troca de examinador depois da nota: a nota do anterior não vale para o novo", async () => {
      const exam = await restrictedExam();
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      await admin`update health_exams set doctor_id=${COORDINATOR} where id=${exam.id}`;
      expect((await getExaminerClinicalRecord(staff, exam.id)).examinerRecord).toBe(
        "missing",
      );
      await expect(
        confirmExaminerConclusion(doctor, exam.id, { conclusion: "fit" }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await addClinicalNote(doctor, exam.id, {
        content: "Atendimento fictício da nova examinadora.",
      });
      expect(
        (await confirmExaminerConclusion(doctor, exam.id, { conclusion: "fit" }))
          .conclusion,
      ).toBe("fit");
    });

    it("legado: ASO do fluxo A sem registro fica ausente; nota posterior fica posterior; nada é criado pelo sistema", async () => {
      const { exam, preview } = await examWithPreview();
      // ASO legado (antes da 0110): gravado pelo owner do banco, que não passa pelos gatilhos.
      const [legacy] =
        await admin`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin,
          preview_document_id, signature_method, verification_reference, signer_name, signer_registration, signer_uf,
          conclusion, signed_on, storage_path, file_sha256, size_bytes, registered_by, registered_at)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${exam.id}, 'examiner', ${preview.id}, 'icp_brasil',
            'Relatório fictício legado', 'Dr. Examinador Fictício', '71002', 'MA', 'fit',
            '2026-10-21', ${"org_a/f2b/legacy"}, ${"a".repeat(64)}, 10, 'examiner', now() - interval '1 day')
          returning id`;
      const notesBefore =
        await admin`select count(*)::int as n from health_exam_clinical_notes where health_exam_id=${exam.id}`;
      expect(notesBefore[0].n).toBe(0);
      const listed = await listSignedAsos(staff, exam.id);
      expect(listed.find((d) => d.id === legacy.id)?.clinicalRecordStatus).toBe(
        "missing",
      );
      // O acesso histórico segue: a lista, a situação e o prontuário continuam abertos.
      expect((await getExaminerClinicalRecord(owner, exam.id)).examinerRecord).toBe(
        "missing",
      );
      // O examinador registra depois, com a data real (nunca retroativa).
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      const after = await listSignedAsos(staff, exam.id);
      expect(after.find((d) => d.id === legacy.id)?.clinicalRecordStatus).toBe("late");
      const notes =
        await admin`select origin, authored_by_medico_id, recorded_by from health_exam_clinical_notes where health_exam_id=${exam.id}`;
      expect(notes).toEqual([
        { origin: "clinician", authored_by_medico_id: EXAMINER, recorded_by: "examiner" },
      ]);
      const [{ n }] =
        await admin`select count(*)::int as n from aso_signed_documents where health_exam_id=${exam.id}`;
      expect(n).toBe(1);
    });

    it("exame anulado (0108): a situação e o prontuário seguem acessíveis; nenhum ASO nem confirmação entra", async () => {
      const exam = await restrictedExam();
      await annulHealthExam(
        staff,
        exam.id,
        "Exame registrado no trabalhador errado, fictício.",
      );
      // Nota depois da anulação é aceita (o prontuário continua) e aparece na situação.
      await addClinicalNote(examiner, exam.id, { content: NOTE });
      expect((await getExaminerClinicalRecord(owner, exam.id)).examinerRecord).toBe(
        "present",
      );
      expect((await readClinicalRecord(examiner, exam.id)).notes).toHaveLength(1);
      // Com a nota, a anulação continua barrando a confirmação (app e banco).
      await expect(
        confirmExaminerConclusion(examiner, exam.id, { conclusion: "fit" }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(await errorOf(forgeConclusion(exam.id))).toEqual({
        code: "23514",
        constraint_name: "health_exam_annulled",
      });
    });
  },
);
