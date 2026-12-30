/**
 * NOB-110 (auditoria final 29/12, P2-01 reclassificado P1 pelo tech lead): a interpretação
 * individual normal/alterado do exame complementar é dado clínico de trabalhador nomeado. Antes,
 * chegava a toda a equipe do escritório (owner e colaborador sem papel clínico) pela lista de
 * complementares (Server Action e REST), pela resposta da mudança de situação, pela pendência
 * clínica do ASO externo ("resultado alterado") e pela conferência prévia do ASO externo. Decisão
 * conservadora: a equipe recebe o operacional (complementar, data, situação, pendência), sem a
 * interpretação; o examinador do exame e o coordenador do PCMSO em vigor, vinculados e com
 * identidade verificada, continuam recebendo. Dados fictícios.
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

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import {
  putSignedAsoObject,
  removeDocumentObject,
} from "@/shared/integrations/storage/documents-storage";
import { addProcedure } from "@/shared/server/medicine/aso-core";
import {
  listExamProceduresAction,
  listSignedAsosAction,
  previewExternalConferenceAction,
  setExamProcedureResultStatusAction,
} from "@/shared/server/actions/medicine/aso";
import { GET as LIST_PROCEDURES } from "@/app/api/v1/health-exams/[id]/procedures/route";
import { PUT as SET_RESULT } from "@/app/api/v1/health-exams/[id]/procedures/[procedureId]/route";
import {
  GET as LIST_SIGNED,
  POST as REGISTER_SIGNED,
} from "@/app/api/v1/health-exams/[id]/signed-asos/route";
import { POST as CONFERENCE } from "@/app/api/v1/health-exams/[id]/signed-asos/external-conference/route";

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
const examiner: TenantContext = { ...owner, userId: "ext", role: "collaborator" };
const otherDoctor: TenantContext = { ...owner, userId: "other", role: "collaborator" };
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000c1";
const EXTERNAL_EXAMINER = "aaaaaaaa-0000-4000-8000-0000000000c2";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-0000000000c3";

const mockedGate = jest.mocked(requireOfficeStaff);
const pdf = (text = "ASO externo fictício sigilo") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });
/** Documento externo que confere com o exame (admissional, 2026-10-20, apto). */
const doc = {
  origin: "external_clinic",
  signatureMethod: "handwritten",
  verificationReference: "Original físico na pasta fictícia 9",
  signerName: "Dra. Clínica Externa Fictícia",
  signerRegistration: "88001",
  signerUf: "PI",
  conclusion: "fit",
  signedOn: "2026-10-21",
  docWorkerName: "FUNC A",
  docWorkerCpf: "123.456.789-01",
  docCompanyCnpj: "11.222.333/0001-81",
  docExamType: "admissional",
  docExamDate: "2026-10-20",
};
const headers = (ctx: TenantContext) => ({
  "x-dev-tenant": ctx.tenantId,
  "x-dev-user": ctx.userId,
  "x-dev-role": ctx.role,
});
const jsonReq = (ctx: TenantContext, method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/v1/health-exams", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers(ctx) },
  });
const asViewer = (ctx: TenantContext) =>
  mockedGate.mockResolvedValue({
    userId: ctx.userId,
    tenantId: ctx.tenantId,
    plan: ctx.plan,
    role: ctx.role,
  });
const data = <T>(result: { ok: true; data: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) throw new Error(`Ação recusada: ${JSON.stringify(result.error)}`);
  return result.data;
};
/** Nenhum valor de interpretação na resposta inteira (normal/alterado em qualquer campo). */
const leaks = (value: unknown) =>
  /"resultInterpretation":"(normal|altered)"|resultado alterado|interpretação do resultado não informada/.test(
    JSON.stringify(value),
  );

(enabled ? describe : describe.skip)(
  "Sigilo da interpretação do complementar: só o examinador e o coordenador recebem",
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
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('ext','x@example.test'),('other','t@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','ext','collaborator'),('org_a','other','collaborator')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
        (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '70001', 'physician', 'MA', '961', 'internal', 'active'),
        (${EXTERNAL_EXAMINER}, 'org_a', 'Dra. Clínica Externa Fictícia', '88001', 'physician', 'PI', null, 'external', 'active'),
        (${OTHER_DOCTOR}, 'org_a', 'Dr. Outro Médico Fictício', '70003', 'physician', 'MA', null, 'external', 'active')`;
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
      await link(owner, OTHER_DOCTOR, { userId: "other", reason: "Médico fictício." });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      mockedGate.mockReset();
    });

    /** Exame com audiometria ALTERADA registrada pela coordenadora em vigor. */
    async function alteredExam() {
      const exam = await createHealthExam("org_a", {
        employeeId: I.employeeA,
        doctorId: EXTERNAL_EXAMINER,
        examType: "admissional",
        performedAt: "2026-10-20",
        aptitude: "fit",
        clinicalExamModality: "in_person",
      } as Parameters<typeof createHealthExam>[1]);
      const procedure = await addProcedure(coordinator, exam.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "altered",
      });
      return { exam, procedure };
    }
    const params = (id: string) => ({ params: Promise.resolve({ id }) });
    const procedureParams = (id: string, procedureId: string) => ({
      params: Promise.resolve({ id, procedureId }),
    });

    it("lista de complementares: owner e equipe não recebem a interpretação (Server Action e REST); a situação e a data seguem", async () => {
      const { exam } = await alteredExam();
      for (const viewer of [owner, staff, otherDoctor]) {
        asViewer(viewer);
        const viaAction = data(await listExamProceduresAction(exam.id));
        const viaRest = await LIST_PROCEDURES(jsonReq(viewer, "GET"), params(exam.id));
        const restBody = await viaRest.json();

        expect(viaRest.status).toBe(200);
        for (const rows of [viaAction, restBody])
          expect(rows).toEqual([
            expect.objectContaining({
              procedureCode: "0281",
              performedAt: "2026-10-19",
              resultStatus: "available",
              resultInterpretation: null,
              interpretationRestricted: true,
            }),
          ]);
        expect(leaks(viaAction) || leaks(restBody)).toBe(false);
      }
    });

    it("lista de complementares: o examinador do exame e a coordenadora em vigor recebem", async () => {
      const { exam } = await alteredExam();
      for (const viewer of [examiner, coordinator]) {
        asViewer(viewer);
        const viaAction = data(await listExamProceduresAction(exam.id));
        const viaRest = await (
          await LIST_PROCEDURES(jsonReq(viewer, "GET"), params(exam.id))
        ).json();
        for (const rows of [viaAction, viaRest]) {
          expect(rows).toEqual([
            expect.objectContaining({ resultInterpretation: "altered" }),
          ]);
          expect(rows[0].interpretationRestricted).toBeUndefined();
        }
      }
    });

    it("mudança de situação pela equipe: a resposta não devolve a interpretação (Server Action e REST)", async () => {
      const { exam, procedure } = await alteredExam();
      asViewer(staff);
      const viaAction = data(
        await setExamProcedureResultStatusAction(exam.id, procedure.id, {
          resultStatus: "available",
        }),
      );
      const viaRest = await SET_RESULT(
        jsonReq(staff, "PUT", { resultStatus: "available" }),
        procedureParams(exam.id, procedure.id),
      );
      const restBody = await viaRest.json();

      expect(viaRest.status).toBe(200);
      expect(viaAction).toMatchObject({
        resultStatus: "available",
        resultInterpretation: null,
      });
      expect(restBody).toMatchObject({
        resultStatus: "available",
        resultInterpretation: null,
      });
      expect(leaks(viaAction) || leaks(restBody)).toBe(false);
      // A interpretação gravada não mudou: a equipe só deixou de recebê-la.
      const [row] =
        await admin`select result_interpretation from health_exam_procedures where id=${procedure.id}`;
      expect(row.result_interpretation).toBe("altered");
    });

    it("ASO externo: a pendência clínica chega à equipe como pendência, sem 'resultado alterado'; a coordenadora vê o motivo", async () => {
      const { exam } = await alteredExam();
      // Conferência prévia (sem gravar), pela equipe e pela coordenadora.
      asViewer(staff);
      const previewAction = data(await previewExternalConferenceAction(exam.id, doc));
      const previewRest = await (
        await CONFERENCE(jsonReq(staff, "POST", doc), params(exam.id))
      ).json();
      for (const preview of [previewAction, previewRest]) {
        expect(preview.clinicalReleaseRequired).toBe(true);
        expect(preview.divergences).toEqual([
          expect.objectContaining({ field: "alteredResult", kind: "clinical" }),
        ]);
        expect(leaks(preview)).toBe(false);
      }
      const coordinatorPreview = await (
        await CONFERENCE(jsonReq(coordinator, "POST", doc), params(exam.id))
      ).json();
      expect(coordinatorPreview.divergences).toEqual([
        expect.objectContaining({ field: "alteredResult", found: "resultado alterado" }),
      ]);

      // Registro pelo REST (multipart) como equipe: a resposta não traz o motivo.
      const form = new FormData();
      for (const [key, value] of Object.entries(doc)) form.set(key, value);
      form.set("file", pdf());
      const registered = await REGISTER_SIGNED(
        new NextRequest(`http://localhost/api/v1/health-exams/${exam.id}/signed-asos`, {
          method: "POST",
          body: form,
          headers: headers(staff),
        }),
        params(exam.id),
      );
      const registeredBody = await registered.json();
      expect(registered.status).toBe(201);
      expect(registeredBody).toMatchObject({
        externalStatus: "pending_clinical_release",
        clinicalPendencies: [expect.objectContaining({ field: "alteredResult" })],
      });
      expect(leaks(registeredBody)).toBe(false);

      // Leitura dos ASOs assinados: equipe (Server Action e REST) sem o motivo; coordenadora com.
      asViewer(staff);
      const listAction = data(await listSignedAsosAction(exam.id));
      const listRest = await (
        await LIST_SIGNED(jsonReq(staff, "GET"), params(exam.id))
      ).json();
      for (const list of [listAction, listRest]) {
        expect(list[0].clinicalPendencies).toEqual([
          expect.objectContaining({ field: "alteredResult", kind: "clinical" }),
        ]);
        expect(leaks(list)).toBe(false);
      }
      const coordinatorList = await (
        await LIST_SIGNED(jsonReq(coordinator, "GET"), params(exam.id))
      ).json();
      expect(coordinatorList[0].clinicalPendencies).toEqual([
        expect.objectContaining({ found: "resultado alterado" }),
      ]);
      // O registro guardado continua íntegro (o sigilo é na saída, não no arquivo).
      const [stored] =
        await admin`select clinical_pendencies from aso_signed_documents where health_exam_id=${exam.id}`;
      expect(JSON.stringify(stored.clinical_pendencies)).toMatch(/resultado alterado/);
    });
  },
);
