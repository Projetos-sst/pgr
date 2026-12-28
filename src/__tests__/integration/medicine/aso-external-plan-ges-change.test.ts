/**
 * NOB-110 (auditoria 12/12, C-03): regressão permanente da reprodução R-03, com as expectativas
 * CORRETAS (invertidas). A efetividade do ASO de clínica externa já registrado usa só fatos do
 * próprio exame (resultado pendente registrado, complementar a revisar, conferência): um plano
 * novo ou um GES novo depois do registro não tiram a efetividade — nem a entrega, nem o pedido de
 * via física, nem o S-2220. O banco e o app aceitam e recusam o mesmo: a disponibilização por SQL
 * direto do app_runtime confere também o nome normalizado e as aptidões específicas. Em
 * `6a9fffa6` o ASO caía em `pending_result` e o app recusava (com a mensagem de "liberação" errada)
 * enquanto o SQL direto aceitava: as asserções abaixo falhariam ali. Dados fictícios.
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
import {
  listSignedAsos,
  registerSignedAso,
} from "@/shared/server/medicine/aso-signed-core";
import { registerDelivery } from "@/shared/server/medicine/aso-delivery-core";
import {
  addProcedure,
  setProcedureResultStatus,
} from "@/shared/server/medicine/aso-core";
import { putSpecificAptitudes } from "@/shared/server/medicine/specific-aptitudes-core";
import { s2220EligibilityProblems } from "@/shared/domains/esocial/s2220";
import {
  addItem,
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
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
const coordinator: TenantContext = { ...owner, userId: "doctor", role: "collaborator" };
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000b1";
const EXTERNAL_EXAMINER = "aaaaaaaa-0000-4000-8000-0000000000b3";
const OTHER_GES = "11111111-1111-4111-8111-1111111111b9";
const WHY = "Justificativa clínica fictícia para o item acrescentado ao plano.";

const pdf = (text = "ASO externo fictício C-03") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });
const doc = () => ({
  origin: "external_clinic",
  signatureMethod: "handwritten",
  verificationReference: "Original físico na pasta fictícia C-03",
  signerName: "Dra. Clínica Externa Fictícia",
  signerRegistration: "88001",
  signerUf: "PI",
  conclusion: "fit",
  signedOn: "2026-10-21",
  docWorkerName: "Func A",
  docWorkerCpf: "123.456.789-01",
  docCompanyCnpj: "11.222.333/0001-81",
  docExamType: "periodic",
  docExamDate: "2026-10-20",
});
const physicalCopyRequest = {
  kind: "physical_copy_requested",
  occurredAt: "2026-10-22T09:00",
};
const handOver = {
  kind: "made_available",
  method: "physical_copy",
  occurredAt: "2026-10-22T10:30",
  evidenceReference: "Entregue em mãos pela técnica fictícia",
};

(enabled ? describe : describe.skip)(
  "C-03: efetividade do fluxo B usa só fatos do próprio exame",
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
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('ext','x@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','ext','collaborator')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '70001', 'physician', 'MA', '961', 'internal', 'active'),
      (${EXTERNAL_EXAMINER}, 'org_a', 'Dra. Clínica Externa Fictícia', '88001', 'physician', 'PI', null, 'external', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
      await link(owner, COORDINATOR, {
        userId: "doctor",
        reason: "Coordenadora fictícia.",
      });
      await link(owner, EXTERNAL_EXAMINER, {
        userId: "ext",
        reason: "Examinadora fictícia.",
      });
      await admin`update risks set noxious_agent_code='02.01.001' where id=${I.riskA}`;
      const source = await registerMedicalRiskSource(owner, I.companyA, {
        kind: "internal",
        pgrId: I.pgrA,
      });
      await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });

    /** Nova versão do plano: proposta (0281/0295) mantida + itens acrescentados. */
    const approvePlan = async (
      extra: { exposureGroup: string; code: string }[] = [],
      note = "Aprovação fictícia.",
    ) => {
      const plan = await createDraft(staff, I.companyA);
      for (const item of (await getPlan(staff, plan.id)).items)
        await decideItem(coordinator, plan.id, item.id, {
          decision: "kept",
          periodicity: "Admissional, anual e demissional",
        });
      for (const e of extra)
        await addItem(coordinator, plan.id, {
          exposureGroup: e.exposureGroup,
          code: e.code,
          periodicity: "Anual",
          justification: WHY,
          examTypes: ["periodic"],
          periodicityMonths: 12,
        });
      return approve(coordinator, plan.id, { note });
    };

    /** Exame periódico com 0281 normal (interpretado pela coordenadora) e ASO externo conferido. */
    const effectiveExternalAso = async () => {
      const exam = await createHealthExam("org_a", {
        employeeId: I.employeeA,
        doctorId: EXTERNAL_EXAMINER,
        examType: "periodic",
        performedAt: "2026-10-20",
        aptitude: "fit",
        clinicalExamModality: "in_person",
      } as Parameters<typeof createHealthExam>[1]);
      await addProcedure(coordinator, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const signed = await registerSignedAso(staff, exam.id, doc(), pdf());
      return { exam, signed };
    };
    const current = async (examId: string) =>
      (await listSignedAsos(staff, examId)).find((d) => d.replacedById === null)!;
    const forge = (
      examId: string,
      signedId: string,
      sha: string,
      kind: string,
      method: string | null,
    ) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
        await tx`insert into aso_deliveries (id, org_id, company_id, health_exam_id, employee_id, signed_document_id,
        document_sha256, kind, method, occurred_at, evidence_reference, recorded_by)
      values (gen_random_uuid(), 'org_a', ${I.companyA}, ${examId}, ${I.employeeA}, ${signedId},
        ${sha}, ${kind}, ${method}, now(), 'Pedido fictício por SQL direto', 'staff')`;
      });
    const settle = async <T>(p: Promise<T>) =>
      p.then(
        () => ({ ok: true as const, code: undefined, message: undefined }),
        (e: { code?: string; message?: string }) => ({
          ok: false as const,
          code: e.code,
          message: e.message,
        }),
      );

    const expectStillEffective = async (
      examId: string,
      signedId: string,
      sha: string,
    ) => {
      const after = await current(examId);
      expect(after).toMatchObject({ externalStatus: "conferred", effective: true });
      expect(s2220EligibilityProblems(after, { currentResolved: true })).toEqual([]);
      await expect(
        registerDelivery(staff, examId, physicalCopyRequest, null),
      ).resolves.toMatchObject({ kind: "physical_copy_requested" });
      await expect(
        registerDelivery(staff, examId, handOver, null),
      ).resolves.toMatchObject({
        kind: "made_available",
      });
      // O SQL direto aceita o mesmo que o app (sem divergência entre as camadas).
      expect(
        await settle(forge(examId, signedId, sha, "made_available", "physical_copy")),
      ).toEqual({
        ok: true,
      });
    };

    it("(a) nova versão do plano exige 1448 a mais: o ASO já registrado continua efetivo", async () => {
      await approvePlan([], "Plano v1 fictício (só proposta).");
      const { exam, signed } = await effectiveExternalAso();
      expect(signed).toMatchObject({ externalStatus: "conferred", effective: true });
      const v2 = await approvePlan(
        [{ exposureGroup: "GES A", code: "1448" }],
        "Plano v2 fictício.",
      );
      expect(v2).toMatchObject({ status: "approved", version: 2 });
      await expectStillEffective(exam.id, signed.id, signed.fileSha256);
    });

    it("(b) trabalhador muda para GES cujo plano exige 1448: continua efetivo", async () => {
      await admin`insert into ges (id, org_id, company_id, work_unit_id, name) values (${OTHER_GES}, 'org_a', ${I.companyA}, ${I.workUnitA}, 'GES Outro Fictício')`;
      await approvePlan(
        [{ exposureGroup: "GES Outro Fictício", code: "1448" }],
        "Plano fictício com item do outro GES.",
      );
      const { exam, signed } = await effectiveExternalAso();
      expect(signed).toMatchObject({ externalStatus: "conferred", effective: true });
      await admin`update employees set ges_id=${OTHER_GES} where id=${I.employeeA}`;
      await expectStillEffective(exam.id, signed.id, signed.fileSha256);
    });

    it("controle: resultado pendente REGISTRADO depois do registro tira a efetividade, com a causa certa", async () => {
      await approvePlan([], "Plano fictício.");
      const { exam, signed } = await effectiveExternalAso();
      const hemogram = await addProcedure(staff, exam.id, {
        code: "0693",
        performedAt: "2026-10-19",
      });
      await setProcedureResultStatus(staff, exam.id, hemogram.id, {
        resultStatus: "pending",
      });
      expect(await current(exam.id)).toMatchObject({
        externalStatus: "pending_result",
        effective: false,
      });
      const refused = await settle(registerDelivery(staff, exam.id, handOver, null));
      expect(refused).toMatchObject({ ok: false, code: "VALIDATION" });
      expect(refused.message).toMatch(/resultado pendente/);
      expect(refused.message).not.toMatch(/liberação pelo coordenador/);
      expect(
        await settle(
          forge(exam.id, signed.id, signed.fileSha256, "made_available", "physical_copy"),
        ),
      ).toMatchObject({ ok: false, code: "42501" });
    });

    it("SQL direto do app_runtime: nome divergente recusado como no app; só acento, caixa e espaços não", async () => {
      await approvePlan([], "Plano fictício.");
      const { exam, signed } = await effectiveExternalAso();
      await admin`update employees set full_name='  fúnc   á ' where id=${I.employeeA}`;
      expect(
        await settle(
          forge(exam.id, signed.id, signed.fileSha256, "made_available", "physical_copy"),
        ),
      ).toEqual({ ok: true });
      await admin`update employees set full_name='Outra Pessoa Fictícia' where id=${I.employeeA}`;
      expect(
        await settle(registerDelivery(staff, exam.id, handOver, null)),
      ).toMatchObject({
        ok: false,
        code: "VALIDATION",
      });
      expect(
        await settle(
          forge(exam.id, signed.id, signed.fileSha256, "made_available", "physical_copy"),
        ),
      ).toMatchObject({ ok: false, code: "42501" });
    });

    it("SQL direto do app_runtime: aptidão específica registrada diferente da impressa recusada como no app", async () => {
      await approvePlan([], "Plano fictício.");
      const exam = await createHealthExam("org_a", {
        employeeId: I.employeeA,
        doctorId: EXTERNAL_EXAMINER,
        examType: "periodic",
        performedAt: "2026-10-20",
        aptitude: "fit",
        clinicalExamModality: "in_person",
      } as Parameters<typeof createHealthExam>[1]);
      await addProcedure(coordinator, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const signed = await registerSignedAso(
        staff,
        exam.id,
        {
          ...doc(),
          docSpecificAptitudes: [{ activityCode: "height_work", result: "fit" }],
        },
        pdf(),
      );
      expect(signed).toMatchObject({ externalStatus: "conferred", effective: true });
      const examinerCtx: TenantContext = {
        ...owner,
        userId: "ext",
        role: "collaborator",
      };
      await putSpecificAptitudes(examinerCtx, exam.id, {
        aptitudes: [{ activityCode: "height_work", result: "unfit" }],
      });
      expect(
        await settle(registerDelivery(staff, exam.id, handOver, null)),
      ).toMatchObject({
        ok: false,
        code: "VALIDATION",
      });
      expect(
        await settle(
          forge(exam.id, signed.id, signed.fileSha256, "made_available", "physical_copy"),
        ),
      ).toMatchObject({ ok: false, code: "42501" });
    });

    it("C-04: com divergência (nome) ou resultado pendente, o pedido de via física é registrado (app e SQL) com orientação; a entrega não", async () => {
      await approvePlan([], "Plano fictício.");
      const { exam, signed } = await effectiveExternalAso();
      await admin`update employees set full_name='Outra Pessoa Fictícia' where id=${I.employeeA}`;
      const copy = await registerDelivery(staff, exam.id, physicalCopyRequest, null);
      expect(copy).toMatchObject({
        kind: "physical_copy_requested",
        pendingNotice: expect.stringMatching(
          /não torna o ASO válido nem conta como entrega/,
        ),
      });
      expect(
        await settle(
          forge(exam.id, signed.id, signed.fileSha256, "physical_copy_requested", null),
        ),
      ).toEqual({ ok: true });
      const hemogram = await addProcedure(staff, exam.id, {
        code: "0693",
        performedAt: "2026-10-19",
      });
      await setProcedureResultStatus(staff, exam.id, hemogram.id, {
        resultStatus: "pending",
      });
      await expect(
        registerDelivery(staff, exam.id, physicalCopyRequest, null),
      ).resolves.toMatchObject({
        pendingNotice: expect.stringMatching(/resultado pendente/),
      });
      expect(
        await settle(registerDelivery(staff, exam.id, handOver, null)),
      ).toMatchObject({
        ok: false,
        code: "VALIDATION",
      });
      expect(
        await admin`select kind from aso_deliveries where health_exam_id=${exam.id}`,
      ).toHaveLength(3);
    });
  },
);
