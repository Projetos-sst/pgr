/**
 * ASO de clínica externa: conferência de 6 campos e liberação clínica pelo coordenador do PCMSO
 * (NOB-163, questionário P4) contra Postgres efêmero. O storage é simulado; banco, RLS e gatilhos
 * são reais:
 * - qualquer um dos 6 campos divergente (trabalhador, CPF, CNPJ, tipo, data, CONCLUSÃO, examinador)
 *   recusa o registro, com a lista e o CPF mascarado; tudo conferindo, o ASO é efetivo;
 * - complementar previsto não registrado ou com resultado pendente recusa o registro (P3);
 * - complementar ALTERADO ou SEM INTERPRETAÇÃO é a única pendência clínica: registrado, mas não
 *   efetivo nem entregue; interpretação que muda depois do registro deixa o ASO pendente de
 *   revisão clínica (derivado na leitura, o documento não muda);
 * - só o coordenador do PCMSO em vigor (médico, vinculado e verificado) libera; owner, equipe,
 *   psicólogo e outros médicos (inclusive o examinador) não; a liberação não altera o documento;
 * - a liberação confere de novo, com o exame travado: presencial, os 6 campos do documento contra o
 *   exame atual (inclusive a conclusão), sem complementar previsto pendente e com complementar a
 *   revisar;
 * - coordenador signatário: nada automático — ele registra, pela conta dele, a avaliação dos
 *   resultados pelo próprio examinador (`examiner_attestation`); examinador do exame que não é o
 *   signatário não registra nada;
 * - ASO não efetivo não é entregue; o pedido de via física é sempre registrado (auditoria C-04:
 *   antes era recusado, o que perdia a manifestação do trabalhador);
 * - complementares (previstos e alterados) gravados vêm da releitura com o exame travado;
 * - revogação volta a pendente; legado sem os 6 campos segue valendo, com aviso;
 * - SQL direto (gatilho e policies), REST, outro tenant 404 e perfil cliente 403. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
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
  canReleaseExternalAso,
  listExternalReleases,
  listSignedAsos,
  previewExternalConference,
  recordExternalRelease,
  registerSignedAso,
  revokeExternalRelease,
} from "@/shared/server/medicine/aso-signed-core";
import { registerDelivery } from "@/shared/server/medicine/aso-delivery-core";
import {
  addProcedure,
  removeProcedure,
  setProcedureResultStatus,
} from "@/shared/server/medicine/aso-core";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import { POST as CONFERENCE } from "@/app/api/v1/health-exams/[id]/signed-asos/external-conference/route";
import {
  GET as LIST_RELEASES,
  POST as RELEASE,
} from "@/app/api/v1/health-exams/[id]/signed-asos/[signedId]/external-releases/route";
import { POST as REVOKE } from "@/app/api/v1/health-exams/[id]/signed-asos/[signedId]/external-releases/[releaseId]/revoke/route";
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
const otherDoctor: TenantContext = { ...owner, userId: "examiner", role: "collaborator" };
const externalDoctor: TenantContext = { ...owner, userId: "ext", role: "collaborator" };
const psychologist: TenantContext = { ...owner, userId: "psy", role: "collaborator" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000061";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-000000000062";
const EXTERNAL_EXAMINER = "aaaaaaaa-0000-4000-8000-000000000063";
const PSYCHOLOGIST = "aaaaaaaa-0000-4000-8000-000000000064";

const pdf = (text = "ASO externo fictício") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });

/** Documento externo que confere com o exame padrão (admissional, 2026-10-20, apto). */
const doc = (overrides: Record<string, string> = {}) => ({
  origin: "external_clinic",
  signatureMethod: "handwritten",
  verificationReference: "Original físico na pasta fictícia 7",
  signerName: "Dra. Clínica Externa Fictícia",
  signerRegistration: "88.001",
  signerUf: "pi",
  conclusion: "fit",
  signedOn: "2026-10-21",
  docWorkerName: "  FUNC   a ",
  docWorkerCpf: "123.456.789-01",
  docCompanyCnpj: "11.222.333/0001-81",
  docExamType: "admissional",
  docExamDate: "2026-10-20",
  ...overrides,
});
const justification = {
  justification: "Restrição compatível com a função, conferida no PCMSO.",
};
const delivery = {
  kind: "made_available",
  method: "physical_copy",
  occurredAt: "2026-10-22T10:30",
  evidenceReference: "Entregue em mãos pela técnica fictícia",
};

const physicalCopyRequest = {
  kind: "physical_copy_requested",
  occurredAt: "2026-10-22T09:00",
};

const jsonReq = (ctx: TenantContext, body?: unknown) =>
  new NextRequest("http://localhost/api/v1/health-exams", {
    method: body === undefined ? "GET" : "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });

(enabled ? describe : describe.skip)(
  "ASO externo: conferência de 6 campos e liberação clínica (NOB-163, P4)",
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
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('examiner','e@example.test'),('ext','x@example.test'),('psy','p@example.test'),('client','c@example.test'),('owner-b','ob@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','examiner','collaborator'),('org_a','ext','collaborator'),('org_a','psy','collaborator'),('org_a','client','org:client'),('org_b','owner-b','owner')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
        (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '70001', 'physician', 'MA', '961', 'internal', 'active'),
        (${OTHER_DOCTOR}, 'org_a', 'Dr. Outro Médico Fictício', '70002', 'physician', 'MA', null, 'external', 'active'),
        (${EXTERNAL_EXAMINER}, 'org_a', 'Dra. Clínica Externa Fictícia', '88001', 'physician', 'PI', null, 'external', 'active'),
        (${PSYCHOLOGIST}, 'org_a', 'Psicóloga Fictícia', '61003', 'psychologist', 'MA', null, 'external', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
        values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
      await link(owner, COORDINATOR, {
        userId: "doctor",
        reason: "Coordenadora fictícia.",
      });
      await link(owner, OTHER_DOCTOR, {
        userId: "examiner",
        reason: "Outro médico fictício.",
      });
      await link(owner, EXTERNAL_EXAMINER, {
        userId: "ext",
        reason: "Examinadora fictícia.",
      });
      await link(owner, PSYCHOLOGIST, { userId: "psy", reason: "Psicóloga fictícia." });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });

    const exam = (overrides: Record<string, unknown> = {}) =>
      createHealthExam("org_a", {
        employeeId: I.employeeA,
        doctorId: EXTERNAL_EXAMINER,
        examType: "admissional",
        performedAt: "2026-10-20",
        aptitude: "fit",
        clinicalExamModality: "in_person",
        ...overrides,
      } as Parameters<typeof createHealthExam>[1]);
    const count = async (examId: string) =>
      Number(
        (
          await admin`select count(*)::int as n from aso_signed_documents where health_exam_id=${examId}`
        )[0].n,
      );
    /**
     * Complementar com resultado alterado no exame: a pendência clínica do ASO externo. A
     * interpretação é dado clínico: registrada pela coordenadora em vigor (a equipe não registra).
     */
    const altered = (examId: string) =>
      addProcedure(coordinator, examId, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "altered",
      });
    /** Exame com audiometria alterada e ASO externo conferindo: pendência clínica. */
    const pendingAso = async (overrides: Record<string, unknown> = {}) => {
      const e = await exam(overrides);
      const procedure = await altered(e.id);
      const signed = await registerSignedAso(staff, e.id, doc(), pdf());
      return { exam: e, signed, procedure };
    };
    const current = async (examId: string) =>
      (await listSignedAsos(staff, examId)).find((d) => d.replacedById === null)!;
    /** A1: impressão digital do conjunto de complementares de hoje (o que a tela mostraria). */
    const reviewFingerprintOf = async (examId: string) =>
      (
        await admin`select public.aso_exam_review_fingerprint('org_a', ${examId}::uuid) as fp`
      )[0].fp as string;
    /** Liberação com a impressão digital do estado atual (a tela recém-aberta). */
    const releaseNow = async (
      ctx: TenantContext,
      examId: string,
      signedId: string,
      body: Record<string, unknown>,
    ) =>
      recordExternalRelease(ctx, examId, signedId, {
        ...body,
        reviewedFingerprint: await reviewFingerprintOf(examId),
      });

    it("cada um dos 6 campos divergente recusa o registro, com a lista; nada é gravado", async () => {
      const e = await exam();
      const cases: [Record<string, string>, RegExp][] = [
        [{ docWorkerName: "Fulano Fictício" }, /Nome do trabalhador: no exame "Func A"/],
        [
          { docWorkerCpf: "987.654.321-00" },
          /CPF do trabalhador: no exame "\*\*\*\.\*\*\*\.\*\*\*-01"; no documento "\*\*\*\.\*\*\*\.\*\*\*-00"/,
        ],
        [
          { docCompanyCnpj: "22.222.222/0001-22" },
          /CNPJ da empresa: no exame "11\.222\.333\/0001-81"/,
        ],
        [
          { docExamType: "periodic" },
          /Tipo de exame: no exame "Admissional"; no documento "Periódico"/,
        ],
        [
          { docExamDate: "2026-10-19" },
          /Data do exame: no exame "2026-10-20"; no documento "2026-10-19"/,
        ],
        [{ signerRegistration: "88002" }, /Médico examinador \(CRM\/UF\)/],
        [
          { conclusion: "unfit" },
          /Conclusão: no exame "Apto \(registro do exame\)"; no documento "Inapto"/,
        ],
      ];
      for (const [patch, message] of cases) {
        const error = await registerSignedAso(staff, e.id, doc(patch), pdf()).catch(
          (err: unknown) => err as { code: string; message: string },
        );
        expect(error).toMatchObject({
          code: "VALIDATION",
          message: expect.stringMatching(message),
        });
        // CPF nunca aparece por inteiro.
        expect((error as { message: string }).message).not.toMatch(
          /12345678901|98765432100/,
        );
      }
      // Exame "apto com restrição": o ASO precisa de apto ou inapto, recusa mesmo com "apto".
      const restricted = await exam({ aptitude: "fit_with_restrictions" });
      await expect(
        registerSignedAso(staff, restricted.id, doc(), pdf()),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/apto com restrição/),
      });
      expect(await count(restricted.id)).toBe(0);
      // Exame sem examinador registrado: também recusa.
      const noDoctor = await exam({ doctorId: null });
      await expect(
        registerSignedAso(staff, noDoctor.id, doc(), pdf()),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/examinador não registrado no exame/),
      });
      // Campos do documento ausentes: recusa antes do arquivo.
      jest.clearAllMocks();
      await expect(
        registerSignedAso(staff, e.id, doc({ docWorkerCpf: "", docExamDate: "" }), pdf()),
      ).rejects.toThrow(/CPF do trabalhador no documento/);
      expect(putSignedAsoObject).not.toHaveBeenCalled();
      expect(await count(e.id)).toBe(0);
      expect(await count(noDoctor.id)).toBe(0);
    });

    it("tudo confere (acentos, maiúsculas e formatação tolerados): conferido e efetivo", async () => {
      const e = await exam();
      const created = await registerSignedAso(staff, e.id, doc(), pdf());
      expect(created).toMatchObject({
        externalStatus: "conferred",
        effective: true,
        clinicalPendencies: [],
        docFacts: {
          workerName: "FUNC   a",
          workerCpfMasked: "***.***.***-01",
          companyCnpj: "11222333000181",
          examType: "admissional",
          examDate: "2026-10-20",
        },
      });
      const [row] =
        await admin`select doc_worker_cpf, doc_company_cnpj, clinical_release_required, clinical_pendencies from aso_signed_documents where id=${created.id}`;
      expect(row).toEqual({
        doc_worker_cpf: "12345678901",
        doc_company_cnpj: "11222333000181",
        clinical_release_required: false,
        clinical_pendencies: null,
      });
      expect(await current(e.id)).toMatchObject({ outdated: false, effective: true });
      await expect(registerDelivery(staff, e.id, delivery, null)).resolves.toMatchObject({
        kind: "made_available",
      });
    });

    it("resultado alterado → pendência clínica: registrado, não efetivo, não pode ser disponibilizado (app e SQL direto)", async () => {
      const { exam: e, signed } = await pendingAso();
      expect(signed).toMatchObject({
        externalStatus: "pending_clinical_release",
        effective: false,
        clinicalPendencies: [
          expect.objectContaining({
            field: "alteredResult",
            kind: "clinical",
            expected: "0281 Audiometria tonal ocupacional",
            found: "resultado alterado",
          }),
        ],
      });
      expect(await current(e.id)).toMatchObject({ outdated: false });
      // Só a interpretação "normal" (registrada por médico) dispensa a revisão.
      const normal = await exam();
      await addProcedure(coordinator, normal.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      expect(await registerSignedAso(staff, normal.id, doc(), pdf("n"))).toMatchObject({
        externalStatus: "conferred",
        effective: true,
      });
      // Sem interpretação (conservador): pendência clínica, como o alterado.
      const blank = await exam();
      await addProcedure(staff, blank.id, { code: "0281", performedAt: "2026-10-19" });
      expect(await registerSignedAso(staff, blank.id, doc(), pdf("b"))).toMatchObject({
        externalStatus: "pending_clinical_release",
        effective: false,
        clinicalPendencies: [
          expect.objectContaining({
            field: "alteredResult",
            found: "interpretação do resultado não informada",
          }),
        ],
      });
      await expect(registerDelivery(staff, e.id, delivery, null)).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/não é efetivo/),
      });
      // NOB-110 (auditoria C-04): o pedido de via física é SEMPRE registrado — antes este teste
      // exigia a recusa (comportamento defeituoso: a manifestação do trabalhador se perdia). A
      // resposta orienta a resolver a pendência e não declara o ASO válido.
      await expect(
        registerDelivery(staff, e.id, physicalCopyRequest, null),
      ).resolves.toMatchObject({
        kind: "physical_copy_requested",
        pendingNotice: expect.stringMatching(
          /não torna o ASO válido.*aguarda a liberação pelo coordenador/,
        ),
      });
      const forgeDelivery = (kind: string, method: string | null) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          await tx`insert into aso_deliveries (id, org_id, company_id, health_exam_id, employee_id, signed_document_id,
            document_sha256, kind, method, occurred_at, evidence_reference, recorded_by)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${e.id}, ${I.employeeA}, ${signed.id},
            ${signed.fileSha256}, ${kind}, ${method}, now(), 'Forjado fictício', 'staff')`;
        });
      await expect(
        forgeDelivery("made_available", "physical_copy"),
      ).rejects.toMatchObject({
        code: "42501",
      });
      // SQL direto: o pedido entra (como no app); a disponibilização continua recusada.
      await forgeDelivery("physical_copy_requested", null);
      expect(
        await admin`select kind from aso_deliveries where health_exam_id=${e.id} order by recorded_at`,
      ).toEqual([
        { kind: "physical_copy_requested" },
        { kind: "physical_copy_requested" },
      ]);
      // Liberado pelo coordenador: a entrega passa a ser aceita; o pedido sai sem aviso.
      await releaseNow(coordinator, e.id, signed.id, justification);
      const copy = await registerDelivery(staff, e.id, physicalCopyRequest, null);
      expect(copy).toMatchObject({ kind: "physical_copy_requested" });
      expect(copy).not.toHaveProperty("pendingNotice");
      await expect(registerDelivery(staff, e.id, delivery, null)).resolves.toMatchObject({
        kind: "made_available",
      });
    });

    it("coordenador em vigor libera: efetivo; o documento assinado fica idêntico", async () => {
      const { exam: e, signed } = await pendingAso();
      const before =
        await admin`select * from aso_signed_documents where id=${signed.id}`;
      expect(await canReleaseExternalAso(coordinator, e.id)).toBe("coordinator_release");
      expect(await canReleaseExternalAso(staff, e.id)).toBeNull();
      const release = await releaseNow(coordinator, e.id, signed.id, justification);
      expect(release).toMatchObject({
        action: "released",
        kind: "coordinator_release",
        releasedByMedicoId: COORDINATOR,
        recordedBy: "doctor",
      });
      const after = await admin`select * from aso_signed_documents where id=${signed.id}`;
      expect(after).toEqual(before);
      expect(after[0]).toMatchObject({
        signer_name: "Dra. Clínica Externa Fictícia",
        conclusion: "fit",
        registered_by: "staff",
      });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "clinically_released",
        effective: true,
        activeRelease: {
          id: release.id,
          kind: "coordinator_release",
          releasedByName: "Dra. Coordenadora Fictícia",
        },
      });
      // Segunda liberação com uma vigente: recusada.
      await expect(
        releaseNow(coordinator, e.id, signed.id, justification),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(registerDelivery(staff, e.id, delivery, null)).resolves.toMatchObject({
        kind: "made_available",
      });
      // ASO sem pendência clínica não tem o que liberar.
      const plain = await exam();
      const conferred = await registerSignedAso(staff, plain.id, doc(), pdf("p"));
      await expect(
        releaseNow(coordinator, plain.id, conferred.id, justification),
      ).rejects.toMatchObject({ code: "VALIDATION" });
    });

    it("A1: a liberação cobre só o conjunto revisado; complementar novo ou interpretação mudada depois volta a pendente (app e SQL); legado sem impressão digital não vale", async () => {
      const { exam: e, signed, procedure } = await pendingAso();
      const release = await releaseNow(coordinator, e.id, signed.id, justification);
      const fingerprint = async () =>
        (
          await admin`select public.aso_exam_review_fingerprint('org_a', ${e.id}::uuid) as fp`
        )[0].fp as string;
      const stored = async (id: string) =>
        (
          await admin`select reviewed_fingerprint from aso_external_releases where id=${id}`
        )[0].reviewed_fingerprint as string | null;
      // O banco grava a impressão digital do conjunto revisado; ela não sai na API.
      expect(await stored(release.id)).toBe(await fingerprint());
      expect(release).not.toHaveProperty("reviewedFingerprint");
      expect(await current(e.id)).toMatchObject({
        externalStatus: "clinically_released",
        effective: true,
      });
      const forgeDelivery = () =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          await tx`insert into aso_deliveries (id, org_id, company_id, health_exam_id, employee_id, signed_document_id,
            document_sha256, kind, method, occurred_at, evidence_reference, recorded_by)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${e.id}, ${I.employeeA}, ${signed.id},
            ${signed.fileSha256}, 'made_available', 'physical_copy', now(), 'Forjado fictício', 'staff')`;
        });

      // Complementar NOVO sem interpretação depois da liberação: a liberação antiga não cobre.
      await addProcedure(staff, e.id, { code: "1448", performedAt: "2026-10-19" });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_review",
        effective: false,
        activeRelease: null,
        supersededRelease: { id: release.id },
      });
      await expect(registerDelivery(staff, e.id, delivery, null)).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/não é efetivo/),
      });
      await expect(forgeDelivery()).rejects.toMatchObject({ code: "42501" });

      // O coordenador revisa o estado atual e libera de novo: a anterior é revogada na mesma
      // transação (histórico preservado, uma só vigente); efetivo.
      const again = await releaseNow(coordinator, e.id, signed.id, justification);
      expect(await current(e.id)).toMatchObject({
        externalStatus: "clinically_released",
        effective: true,
        activeRelease: { id: again.id },
        supersededRelease: null,
      });
      expect(
        (await listExternalReleases(staff, e.id, signed.id)).map((r) => [
          r.action,
          r.revokesId === release.id,
        ]),
      ).toEqual([
        ["released", false],
        ["revoked", true],
        ["released", false],
      ]);

      // Interpretação mudada depois da liberação (alterado → normal): também volta a pendente, e a
      // liberação pode ser renovada mesmo sem alterado hoje (a pendência foi registrada).
      // Rebobina o estado do teste: o complementar novo sai como dono, sem os gatilhos (NOB-110, F2a:
      // complementar com resultado não é apagado por nenhum papel; aqui é só montagem do cenário).
      await admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`delete from health_exam_procedures where health_exam_id=${e.id} and procedure_code='1448'`;
      });
      await setProcedureResultStatus(coordinator, e.id, procedure.id, {
        resultInterpretation: "normal",
      });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_review",
        effective: false,
      });
      await expect(forgeDelivery()).rejects.toMatchObject({ code: "42501" });
      const renewed = await releaseNow(coordinator, e.id, signed.id, justification);
      expect(await current(e.id)).toMatchObject({ effective: true });

      // SQL direto do coordenador com impressão digital forjada (ou sem ela): o gatilho recusa — o
      // valor gravado é o que o coordenador revisou, nunca sobrescrito.
      await revokeExternalRelease(
        coordinator,
        e.id,
        signed.id,
        renewed.id,
        justification,
      );
      const forge = (value: string | null) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'doctor', true)`;
          return tx`insert into aso_external_releases (org_id, company_id, health_exam_id, signed_aso_id, action, kind, justification, released_by_medico_id, recorded_by, reviewed_fingerprint)
          values ('org_a', ${I.companyA}, ${e.id}, ${signed.id}, 'released', 'coordinator_release', 'Liberação forjada fictícia.', ${COORDINATOR}, 'doctor', ${value}) returning id`;
        });
      for (const value of ["forjado", null])
        await expect(forge(value)).rejects.toMatchObject({
          code: "23514",
          constraint_name: "aso_external_releases_fingerprint",
        });
      const forged = await forge(await fingerprint());
      expect(await stored(forged[0].id)).toBe(await fingerprint());

      // Legado (liberação anterior à 0106, sem impressão digital): nunca confere — lado seguro.
      await admin`update aso_external_releases set reviewed_fingerprint=null where signed_aso_id=${signed.id}`;
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_review",
        effective: false,
      });
      await expect(forgeDelivery()).rejects.toMatchObject({ code: "42501" });
    });

    it("A1 (corrida): a liberação vale para o estado que o coordenador viu; mudou depois de abrir a tela, recusa (app e gatilho)", async () => {
      const { exam: e, signed } = await pendingAso();
      // A tela abre com o estado X: a impressão digital vem com o ASO assinado.
      const seen = (await current(e.id)).reviewFingerprint;
      expect(seen).toMatch(/^[0-9a-f]{64}$/);
      // Outro complementar alterado entra depois (estado Y).
      await addProcedure(coordinator, e.id, {
        code: "0693",
        performedAt: "2026-10-19",
        resultInterpretation: "altered",
      });
      const changed = {
        code: "VALIDATION",
        message: expect.stringMatching(
          /O estado clínico mudou desde que você abriu a tela/,
        ),
      };
      await expect(
        recordExternalRelease(coordinator, e.id, signed.id, {
          ...justification,
          reviewedFingerprint: seen,
        }),
      ).rejects.toMatchObject(changed);
      // Sem a impressão digital também é recusada (validação da entrada).
      expect(() =>
        recordExternalRelease(coordinator, e.id, signed.id, justification),
      ).toThrow(/O estado clínico mudou desde que você abriu a tela/);
      // SQL direto com a impressão de X: o gatilho recusa.
      await expect(
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'doctor', true)`;
          await tx`insert into aso_external_releases (org_id, company_id, health_exam_id, signed_aso_id, action, kind, justification, released_by_medico_id, recorded_by, reviewed_fingerprint)
            values ('org_a', ${I.companyA}, ${e.id}, ${signed.id}, 'released', 'coordinator_release', 'Liberação forjada fictícia.', ${COORDINATOR}, 'doctor', ${seen ?? null})`;
        }),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "aso_external_releases_fingerprint",
      });
      expect((await listExternalReleases(staff, e.id, signed.id)).length).toBe(0);
      // Reaberta a tela (estado Y), o coordenador revisa e libera; grava o que ele viu.
      const fresh = (await current(e.id)).reviewFingerprint;
      expect(fresh).not.toBe(seen);
      await expect(
        recordExternalRelease(coordinator, e.id, signed.id, {
          ...justification,
          reviewedFingerprint: fresh,
        }),
      ).resolves.toMatchObject({ action: "released" });
      expect(await current(e.id)).toMatchObject({ effective: true });
    });

    it("nada a liberar (conferido, sem complementar a revisar): 422 claro, nunca 403 da RLS", async () => {
      const e = await exam();
      const signed = await registerSignedAso(staff, e.id, doc(), pdf());
      expect(await current(e.id)).toMatchObject({ externalStatus: "conferred" });
      await expect(
        releaseNow(coordinator, e.id, signed.id, justification),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/Não há pendência clínica a liberar/),
      });
      // Pendência derivada depois do registro (alterado novo), liberada; depois o alterado vira
      // normal: a liberação fica superada, o ASO volta a "conferido" e nova tentativa é 422.
      const procedure = await altered(e.id);
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_review",
      });
      await releaseNow(coordinator, e.id, signed.id, justification);
      await admin`update health_exam_procedures set result_interpretation='normal' where id=${procedure.id}`;
      expect(await current(e.id)).toMatchObject({
        externalStatus: "conferred",
        supersededRelease: expect.objectContaining({ kind: "coordinator_release" }),
      });
      await expect(
        releaseNow(coordinator, e.id, signed.id, justification),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/Não há pendência clínica a liberar/),
      });
    });

    it("a liberação confere de novo o estado do exame: sem alterado, remoto ou com complementar pendente, recusa", async () => {
      // O resultado deixou de ser alterado depois do registro: nada a liberar.
      const first = await pendingAso();
      await admin`update health_exam_procedures set result_interpretation='normal' where id=${first.procedure.id}`;
      await expect(
        releaseNow(coordinator, first.exam.id, first.signed.id, justification),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(
          /não há complementar com resultado alterado ou sem interpretação/,
        ),
      });
      // Exame passou a remoto: recusa (não liberável).
      const second = await pendingAso();
      await admin`update health_exams set clinical_exam_modality='remote' where id=${second.exam.id}`;
      await expect(
        releaseNow(coordinator, second.exam.id, second.signed.id, justification),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/telemedicina/),
      });
      expect(
        Number((await admin`select count(*)::int as n from aso_external_releases`)[0].n),
      ).toBe(0);
    });

    it("a liberação confere de novo os 6 campos: aptidão editada depois do registro ou linha legada com conclusão divergente, recusa", async () => {
      // Aptidão do exame editada depois do registro: a conclusão do documento não confere mais.
      const edited = await pendingAso();
      await admin`update health_exams set aptitude='unfit' where id=${edited.exam.id}`;
      await expect(
        releaseNow(coordinator, edited.exam.id, edited.signed.id, justification),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/não confere com o exame atual.*Conclusão/),
      });
      // Linha legada (0098): pendência registrada pela conclusão diferente da aptidão, hoje
      // bloqueio de cadastro. Mesmo com complementar alterado no exame, não é liberável.
      const legacy = await exam();
      await altered(legacy.id);
      const legacyId = "aaaaaaaa-0000-4000-8000-0000000000aa";
      await admin.unsafe(
        "alter table public.aso_signed_documents disable trigger aso_signed_external_conference_guard",
      );
      try {
        await admin`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin, signature_method,
          verification_reference, signer_name, signer_registration, signer_uf, conclusion, signed_on, storage_path,
          file_sha256, size_bytes, registered_by, doc_worker_name, doc_worker_cpf, doc_company_cnpj, doc_exam_type,
          doc_exam_date, clinical_release_required, clinical_pendencies)
        values (${legacyId}, 'org_a', ${I.companyA}, ${legacy.id}, 'external_clinic', 'handwritten', 'Legado fictício',
          'Dra. Clínica Externa Fictícia', '88001', 'PI', 'unfit', '2026-10-21', ${"org_a/legado/" + Math.random()},
          ${"a".repeat(64)}, 10, 'staff', 'Func A', '12345678901', '11222333000181', 'admissional', '2026-10-20',
          true, ${admin.json([{ field: "conclusion", kind: "clinical" }])})`;
      } finally {
        await admin.unsafe(
          "alter table public.aso_signed_documents enable trigger aso_signed_external_conference_guard",
        );
      }
      await expect(
        releaseNow(coordinator, legacy.id, legacyId, justification),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/Conclusão: no exame "Apto/),
      });
      expect(
        Number((await admin`select count(*)::int as n from aso_external_releases`)[0].n),
      ).toBe(0);
    });

    it("interpretação mudou depois do registro: pendente de revisão clínica (derivado), sem entrega; a liberação torna efetivo", async () => {
      const e = await exam();
      const proc = await addProcedure(coordinator, e.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const signed = await registerSignedAso(staff, e.id, doc(), pdf("r"));
      expect(signed).toMatchObject({ externalStatus: "conferred", effective: true });
      const before =
        await admin`select * from aso_signed_documents where id=${signed.id}`;
      // A equipe não muda a interpretação; o examinador do exame (signatário) muda.
      await expect(
        setProcedureResultStatus(staff, e.id, proc.id, {
          resultInterpretation: "altered",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await setProcedureResultStatus(externalDoctor, e.id, proc.id, {
        resultInterpretation: "altered",
      });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_review",
        effective: false,
      });
      // O documento assinado não muda.
      expect(
        await admin`select * from aso_signed_documents where id=${signed.id}`,
      ).toEqual(before);
      await expect(registerDelivery(staff, e.id, delivery, null)).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/não é efetivo/),
      });
      // Policy de entrega: o SQL direto também é recusado.
      await expect(
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          await tx`insert into aso_deliveries (id, org_id, company_id, health_exam_id, employee_id, signed_document_id,
            document_sha256, kind, method, occurred_at, evidence_reference, recorded_by)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${e.id}, ${I.employeeA}, ${signed.id},
            ${signed.fileSha256}, 'made_available', 'physical_copy', now(), 'Forjado fictício', 'staff')`;
        }),
      ).rejects.toMatchObject({ code: "42501" });
      // Interpretação nula com resultado disponível também exige revisão (SQL do owner simula
      // dado anterior à regra).
      await admin`update health_exam_procedures set result_interpretation=null where id=${proc.id}`;
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_review",
      });
      await admin`update health_exam_procedures set result_interpretation='altered' where id=${proc.id}`;
      const release = await releaseNow(coordinator, e.id, signed.id, justification);
      expect(release).toMatchObject({ kind: "coordinator_release" });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "clinically_released",
        effective: true,
      });
      await expect(registerDelivery(staff, e.id, delivery, null)).resolves.toMatchObject({
        kind: "made_available",
      });
    });

    it("aproveitamento aceito com fonte sem interpretação: o gatilho exige a pendência clínica", async () => {
      // Fonte: audiometria disponível, sem interpretação, em exame anterior da mesma empresa.
      const source = await exam({ examType: "periodic", performedAt: "2026-09-01" });
      const sourceProc = await addProcedure(staff, source.id, {
        code: "0281",
        performedAt: "2026-09-01",
      });
      const e = await exam();
      await admin`insert into aso_procedure_reuses (org_id, company_id, health_exam_id, action, source_procedure_id,
          procedure_code, justification, author_medico_id, recorded_by)
        values ('org_a', ${I.companyA}, ${e.id}, 'accepted', ${sourceProc.id}, '0281',
          'Audiometria recente na mesma empresa, fictícia.', ${COORDINATOR}, 'doctor')`;
      const insert = (required: boolean) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          await tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin, signature_method,
            verification_reference, signer_name, signer_registration, signer_uf, conclusion, signed_on, storage_path,
            file_sha256, size_bytes, registered_by, doc_worker_name, doc_worker_cpf, doc_company_cnpj, doc_exam_type,
            doc_exam_date, clinical_release_required, clinical_pendencies)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${e.id}, 'external_clinic', 'handwritten', 'Forjado fictício',
            'Dra. Clínica Externa Fictícia', '88001', 'PI', 'fit', '2026-10-21', ${"org_a/x/" + Math.random()},
            ${"b".repeat(64)}, 10, 'staff', 'Func A', '12345678901', '11222333000181', 'admissional', '2026-10-20',
            ${required}, ${required ? tx.json([{ field: "alteredResult" }]) : null})`;
        });
      await expect(insert(false)).rejects.toMatchObject({ code: "23514" });
      await expect(insert(true)).resolves.toBeUndefined();
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_release",
      });
    });

    it("resultado pendente depois do registro (mesmo liberado): não efetivo e sem entrega (app e SQL direto)", async () => {
      const forgeDelivery = (examId: string, signedId: string, sha: string) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          await tx`insert into aso_deliveries (id, org_id, company_id, health_exam_id, employee_id, signed_document_id,
            document_sha256, kind, method, occurred_at, evidence_reference, recorded_by)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${examId}, ${I.employeeA}, ${signedId},
            ${sha}, 'made_available', 'physical_copy', now(), 'Forjado fictício', 'staff')`;
        });
      // Conferido (normal) → a equipe marca o resultado como pendente: deixa de ser efetivo.
      const e = await exam();
      const proc = await addProcedure(coordinator, e.id, {
        code: "0281",
        performedAt: "2026-10-19",
        resultInterpretation: "normal",
      });
      const signed = await registerSignedAso(staff, e.id, doc(), pdf("p"));
      expect(signed).toMatchObject({ externalStatus: "conferred", effective: true });
      await setProcedureResultStatus(staff, e.id, proc.id, { resultStatus: "pending" });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_result",
        effective: false,
      });
      await expect(registerDelivery(staff, e.id, delivery, null)).rejects.toMatchObject({
        code: "VALIDATION",
      });
      await expect(
        forgeDelivery(e.id, signed.id, signed.fileSha256),
      ).rejects.toMatchObject({
        code: "42501",
      });
      // Volta a disponível sem interpretação (a pendente a limpou): exige revisão.
      await setProcedureResultStatus(staff, e.id, proc.id, { resultStatus: "available" });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_review",
        effective: false,
      });

      // Liberado e depois com o resultado marcado pendente: a liberação não sustenta o ASO.
      const released = await pendingAso();
      await releaseNow(coordinator, released.exam.id, released.signed.id, justification);
      await setProcedureResultStatus(staff, released.exam.id, released.procedure.id, {
        resultStatus: "pending",
      });
      expect(await current(released.exam.id)).toMatchObject({
        externalStatus: "pending_result",
        effective: false,
      });
      await expect(
        registerDelivery(staff, released.exam.id, delivery, null),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(
        forgeDelivery(released.exam.id, released.signed.id, released.signed.fileSha256),
      ).rejects.toMatchObject({ code: "42501" });
      // O registro também recusa ASO externo com resultado pendente no exame (previsto ou não).
      const pendingNow = await exam();
      await addProcedure(staff, pendingNow.id, {
        code: "1448",
        performedAt: "2026-10-19",
        resultStatus: "pending",
      });
      await expect(
        registerSignedAso(staff, pendingNow.id, doc(), pdf("q")),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(await count(pendingNow.id)).toBe(0);
    });

    it("complementar não é excluído depois do ASO assinado nem quando é fonte de aproveitamento (app e SQL direto)", async () => {
      const asStaff = (fn: (tx: postgres.TransactionSql) => Promise<unknown>) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          return fn(tx);
        });
      // (a) exame com ASO assinado (aqui com pendência clínica pelo alterado).
      const { exam: e, procedure } = await pendingAso();
      await expect(removeProcedure(staff, e.id, procedure.id)).rejects.toMatchObject({
        code: "IN_USE",
        message: expect.stringMatching(/já tem ASO assinado/),
      });
      await expect(
        asStaff((tx) => tx`delete from health_exam_procedures where id=${procedure.id}`),
      ).rejects.toMatchObject({
        code: "23503",
        constraint_name: "health_exam_procedures_in_use",
      });
      // (b) fonte de aproveitamento com aceite vigente em outro exame (sem ASO assinado).
      const source = await exam({ examType: "periodic", performedAt: "2026-09-01" });
      const sourceProc = await addProcedure(staff, source.id, {
        code: "0281",
        performedAt: "2026-09-01",
      });
      const target = await exam();
      await admin`insert into aso_procedure_reuses (org_id, company_id, health_exam_id, action, source_procedure_id,
          procedure_code, justification, author_medico_id, recorded_by)
        values ('org_a', ${I.companyA}, ${target.id}, 'accepted', ${sourceProc.id}, '0281',
          'Audiometria recente na mesma empresa, fictícia.', ${COORDINATOR}, 'doctor')`;
      await expect(
        removeProcedure(staff, source.id, sourceProc.id),
      ).rejects.toMatchObject({
        code: "IN_USE",
        message: expect.stringMatching(/aproveitado/),
      });
      await expect(
        asStaff((tx) => tx`delete from health_exam_procedures where id=${sourceProc.id}`),
      ).rejects.toMatchObject({
        code: "23503",
        constraint_name: "health_exam_procedures_in_use",
      });
      expect(
        Number(
          (
            await admin`select count(*)::int as n from health_exam_procedures where id in (${procedure.id}, ${sourceProc.id})`
          )[0].n,
        ),
      ).toBe(2);
    });

    it("SQL direto: liberação recusada pelo banco quando a aptidão do exame mudou depois do registro", async () => {
      const { exam: e, signed } = await pendingAso();
      await admin`update health_exams set aptitude='unfit' where id=${e.id}`;
      await expect(
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'doctor', true)`;
          await tx`insert into aso_external_releases (org_id, company_id, health_exam_id, signed_aso_id, action, kind,
            justification, released_by_medico_id, recorded_by)
          values ('org_a', ${I.companyA}, ${e.id}, ${signed.id}, 'released', 'coordinator_release',
            'Forjado fictício por SQL direto.', ${COORDINATOR}, 'doctor')`;
        }),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "aso_external_releases_conference",
      });
      expect(
        Number((await admin`select count(*)::int as n from aso_external_releases`)[0].n),
      ).toBe(0);
    });

    it("owner, equipe, psicólogo e outros médicos (inclusive o examinador) não liberam (app e SQL direto)", async () => {
      const { exam: e, signed } = await pendingAso();
      for (const ctx of [owner, staff, psychologist, otherDoctor, externalDoctor])
        await expect(
          releaseNow(ctx, e.id, signed.id, justification),
        ).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
      const forge = (actor: string, medicoId: string) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', ${actor}, true)`;
          await tx`insert into aso_external_releases (org_id, company_id, health_exam_id, signed_aso_id, action,
            justification, released_by_medico_id, recorded_by, reviewed_fingerprint)
          values ('org_a', ${I.companyA}, ${e.id}, ${signed.id}, 'released', 'Forjado fictício por SQL direto.', ${medicoId}, ${actor},
            public.aso_exam_review_fingerprint('org_a', ${e.id}::uuid))`;
        });
      await expect(forge("staff", COORDINATOR)).rejects.toMatchObject({ code: "42501" });
      await expect(forge("ext", EXTERNAL_EXAMINER)).rejects.toMatchObject({
        code: "42501",
      });
      await expect(forge("examiner", OTHER_DOCTOR)).rejects.toMatchObject({
        code: "42501",
      });
      await expect(forge("psy", PSYCHOLOGIST)).rejects.toMatchObject({ code: "42501" });
      expect(await current(e.id)).toMatchObject({
        effective: false,
        activeRelease: null,
      });
    });

    it("coordenador signatário: pendente até registrar, pela conta dele, a avaliação do próprio examinador; nunca automático (app e SQL direto)", async () => {
      const forge = (
        examId: string,
        signedId: string,
        kind = "coordinator_release",
        actor = "doctor",
      ) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', ${actor}, true)`;
          await tx`insert into aso_external_releases (org_id, company_id, health_exam_id, signed_aso_id, action, kind,
            justification, released_by_medico_id, recorded_by, reviewed_fingerprint)
          values ('org_a', ${I.companyA}, ${examId}, ${signedId}, 'released', ${kind}, 'Forjado fictício por SQL direto.', ${COORDINATOR}, ${actor},
            public.aso_exam_review_fingerprint('org_a', ${examId}::uuid))`;
        });
      const coordinatorDoc = doc({
        signerName: "Dra. Coordenadora Fictícia",
        signerRegistration: "70001",
        signerUf: "MA",
      });
      // A coordenadora é a examinadora e a signatária: o registro pela equipe fica PENDENTE.
      const own = await exam({ doctorId: COORDINATOR });
      await altered(own.id);
      await expect(
        previewExternalConference(staff, own.id, coordinatorDoc),
      ).resolves.toMatchObject({ canRegister: true, clinicalReleaseRequired: true });
      const ownSigned = await registerSignedAso(
        staff,
        own.id,
        coordinatorDoc,
        pdf("own"),
      );
      expect(ownSigned).toMatchObject({
        externalStatus: "pending_clinical_release",
        effective: false,
      });
      await expect(registerDelivery(staff, own.id, delivery, null)).rejects.toMatchObject(
        {
          code: "VALIDATION",
        },
      );
      const before =
        await admin`select * from aso_signed_documents where id=${ownSigned.id}`;
      // Liberação comum por SQL direto: recusada (ninguém libera a própria conclusão); a
      // avaliação forjada por outra conta também.
      await expect(forge(own.id, ownSigned.id)).rejects.toMatchObject({ code: "42501" });
      await expect(
        forge(own.id, ownSigned.id, "examiner_attestation", "staff"),
      ).rejects.toMatchObject({ code: "42501" });
      // Equipe não registra a avaliação; a própria coordenadora-signatária registra.
      expect(await canReleaseExternalAso(coordinator, own.id)).toBe(
        "examiner_attestation",
      );
      await expect(
        releaseNow(staff, own.id, ownSigned.id, justification),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      const attestation = await releaseNow(
        coordinator,
        own.id,
        ownSigned.id,
        justification,
      );
      expect(attestation).toMatchObject({
        action: "released",
        kind: "examiner_attestation",
        releasedByMedicoId: COORDINATOR,
        recordedBy: "doctor",
      });
      expect(await current(own.id)).toMatchObject({
        externalStatus: "examiner_attested",
        effective: true,
        activeRelease: { kind: "examiner_attestation" },
      });
      // Nunca muda a conclusão nem a autoria do documento.
      expect(
        await admin`select * from aso_signed_documents where id=${ownSigned.id}`,
      ).toEqual(before);
      await expect(
        registerDelivery(staff, own.id, delivery, null),
      ).resolves.toMatchObject({ kind: "made_available" });

      // A coordenadora passou a ser a examinadora do exame, mas NÃO é a signatária: recusa
      // (nem liberação nem avaliação), no app e no banco.
      const { exam: moved, signed: movedSigned } = await pendingAso();
      await admin`update health_exams set doctor_id=${COORDINATOR} where id=${moved.id}`;
      expect(await canReleaseExternalAso(coordinator, moved.id)).toBeNull();
      await expect(
        releaseNow(coordinator, moved.id, movedSigned.id, justification),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        message: expect.stringMatching(/ninguém revisa a própria conclusão/),
      });
      // O signatário deixou de ser o examinador do exame: o gatilho de conferência recusa (23514)...
      await expect(forge(moved.id, movedSigned.id)).rejects.toMatchObject({
        code: "23514",
      });
      // ...e, sem ele, a policy também recusa (42501) os dois tipos.
      await admin.unsafe(
        "alter table public.aso_external_releases disable trigger aso_external_releases_conference_guard",
      );
      try {
        await expect(forge(moved.id, movedSigned.id)).rejects.toMatchObject({
          code: "42501",
        });
        await expect(
          forge(moved.id, movedSigned.id, "examiner_attestation"),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await admin.unsafe(
          "alter table public.aso_external_releases enable trigger aso_external_releases_conference_guard",
        );
      }
      // Controle: em exame de outro examinador, a liberação comum direta passa.
      const { exam: e, signed } = await pendingAso();
      await expect(forge(e.id, signed.id)).resolves.toBeUndefined();
    });

    it("revogação volta a pendente; revogar de novo é recusado; só inclusão", async () => {
      const { exam: e, signed } = await pendingAso();
      const release = await releaseNow(coordinator, e.id, signed.id, justification);
      await expect(
        revokeExternalRelease(staff, e.id, signed.id, release.id, justification),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      const revoked = await revokeExternalRelease(
        coordinator,
        e.id,
        signed.id,
        release.id,
        {
          justification: "Restrição precisa ser reavaliada pelo examinador.",
        },
      );
      expect(revoked).toMatchObject({ action: "revoked", revokesId: release.id });
      expect(await current(e.id)).toMatchObject({
        externalStatus: "pending_clinical_release",
        effective: false,
      });
      await expect(registerDelivery(staff, e.id, delivery, null)).rejects.toMatchObject({
        code: "VALIDATION",
      });
      await expect(
        revokeExternalRelease(coordinator, e.id, signed.id, release.id, justification),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(
        revokeExternalRelease(coordinator, e.id, signed.id, revoked.id, justification),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      const history = await listExternalReleases(staff, e.id, signed.id);
      expect(history.map((r) => [r.action, r.revokedById])).toEqual([
        ["released", revoked.id],
        ["revoked", null],
      ]);
      // Nova liberação depois da revogação: vale de novo.
      await releaseNow(coordinator, e.id, signed.id, justification);
      expect(await current(e.id)).toMatchObject({ effective: true });
      const as = (sqlText: (tx: postgres.TransactionSql) => Promise<unknown>) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'doctor', true)`;
          return sqlText(tx);
        });
      await expect(
        as(
          (tx) =>
            tx`update aso_external_releases set justification='Alterado por SQL direto.'`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        as((tx) => tx`delete from aso_external_releases`),
      ).rejects.toMatchObject({
        code: "42501",
      });
    });

    it("SQL direto: ASO externo sem os 6 campos, divergente, com conclusão diferente ou sem a pendência do alterado é recusado pelo gatilho", async () => {
      const e = await exam();
      await altered(e.id);
      const insert = (
        o: {
          cpf?: string | null;
          required?: boolean;
          conclusion?: string;
          examId?: string;
        } = {},
      ) =>
        runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
          await tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin, signature_method,
            verification_reference, signer_name, signer_registration, signer_uf, conclusion, signed_on, storage_path,
            file_sha256, size_bytes, registered_by, doc_worker_name, doc_worker_cpf, doc_company_cnpj, doc_exam_type,
            doc_exam_date, clinical_release_required, clinical_pendencies)
          values (gen_random_uuid(), 'org_a', ${I.companyA}, ${o.examId ?? e.id}, 'external_clinic', 'handwritten', 'Forjado fictício',
            'Dra. Clínica Externa Fictícia', '88001', 'PI', ${o.conclusion ?? "fit"}, '2026-10-21', ${"org_a/x/" + Math.random()},
            ${"d".repeat(64)}, 10, 'staff', ${o.cpf === null ? null : "Func A"}, ${o.cpf === undefined ? "12345678901" : o.cpf},
            ${o.cpf === null ? null : "11222333000181"}, ${o.cpf === null ? null : "admissional"},
            ${o.cpf === null ? null : "2026-10-20"}, ${o.required ?? false},
            ${o.required ? tx.json([{ field: "alteredResult" }]) : null})`;
        });
      await expect(insert({ cpf: null })).rejects.toMatchObject({ code: "23514" });
      await expect(insert({ cpf: "98765432100", required: true })).rejects.toMatchObject({
        code: "23514",
      });
      // Conclusão diferente da aptidão: recusa (mesmo com a pendência marcada).
      await expect(insert({ conclusion: "unfit", required: true })).rejects.toMatchObject(
        {
          code: "23514",
        },
      );
      // Resultado alterado sem a pendência: recusa (não há registro "avaliado" automático).
      await expect(insert({ required: false })).rejects.toMatchObject({ code: "23514" });
      await expect(insert({ required: true })).resolves.toBeUndefined();
      expect(await count(e.id)).toBe(1);
      // Exame "apto com restrição": recusa sempre.
      const restricted = await exam({ aptitude: "fit_with_restrictions" });
      await expect(insert({ examId: restricted.id })).rejects.toMatchObject({
        code: "23514",
      });
    });

    it("legado do fluxo B (sem os 6 campos) segue valendo, com aviso de registro anterior à conferência", async () => {
      const e = await exam();
      await admin.unsafe(
        "alter table public.aso_signed_documents disable trigger aso_signed_external_conference_guard",
      );
      try {
        await admin`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin, signature_method,
          verification_reference, signer_name, signer_registration, signer_uf, conclusion, signed_on, storage_path,
          file_sha256, size_bytes, registered_by)
        values (gen_random_uuid(), 'org_a', ${I.companyA}, ${e.id}, 'external_clinic', 'handwritten', 'Legado fictício',
          'Dra. Legado Fictícia', '80001', 'MA', 'fit', '2026-10-21', ${"org_a/legado/" + Math.random()},
          ${"e".repeat(64)}, 10, 'staff')`;
      } finally {
        await admin.unsafe(
          "alter table public.aso_signed_documents enable trigger aso_signed_external_conference_guard",
        );
      }
      expect(await current(e.id)).toMatchObject({
        externalStatus: "legacy",
        effective: true,
        docFacts: null,
        outdated: false,
      });
      await expect(registerDelivery(staff, e.id, delivery, null)).resolves.toMatchObject({
        kind: "made_available",
      });
    });

    it("REST: conferência prévia sem gravar; liberação 201, lista, revogação 201; outro tenant 404; cliente 403", async () => {
      const { exam: e, signed } = await pendingAso();
      const params = { params: Promise.resolve({ id: e.id }) };
      const res = await CONFERENCE(
        jsonReq(staff, { ...doc({ docExamDate: "2026-10-18" }) }),
        params,
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({
        canRegister: false,
        divergences: expect.arrayContaining([
          expect.objectContaining({ field: "examDate", kind: "registration" }),
          expect.objectContaining({ field: "alteredResult", kind: "clinical" }),
        ]),
        exam: { workerCpfMasked: "***.***.***-01" },
      });
      expect(JSON.stringify(body)).not.toMatch(/12345678901/);
      await expect(previewExternalConference(staff, e.id, doc())).resolves.toMatchObject({
        canRegister: true,
        clinicalReleaseRequired: true,
      });
      // Conclusão diferente: a conferência prévia já aponta a recusa.
      await expect(
        previewExternalConference(staff, e.id, doc({ conclusion: "unfit" })),
      ).resolves.toMatchObject({
        canRegister: false,
        divergences: expect.arrayContaining([
          expect.objectContaining({ field: "conclusion", kind: "registration" }),
        ]),
      });

      const releaseParams = {
        params: Promise.resolve({ id: e.id, signedId: signed.id }),
      };
      const releaseBody = {
        ...justification,
        reviewedFingerprint: await reviewFingerprintOf(e.id),
      };
      expect((await RELEASE(jsonReq(staff, releaseBody), releaseParams)).status).toBe(
        403,
      );
      const created = await RELEASE(jsonReq(coordinator, releaseBody), releaseParams);
      expect(created.status).toBe(201);
      const { id: releaseId } = await created.json();
      const listed = await LIST_RELEASES(jsonReq(staff), releaseParams);
      expect(listed.status).toBe(200);
      expect(await listed.json()).toHaveLength(1);
      const revoke = await REVOKE(jsonReq(coordinator, justification), {
        params: Promise.resolve({ id: e.id, signedId: signed.id, releaseId }),
      });
      expect(revoke.status).toBe(201);

      expect((await CONFERENCE(jsonReq(ownerB, doc()), params)).status).toBe(404);
      expect((await LIST_RELEASES(jsonReq(ownerB), releaseParams)).status).toBe(404);
      expect((await RELEASE(jsonReq(ownerB, releaseBody), releaseParams)).status).toBe(
        404,
      );
      const client: TenantContext = { ...owner, userId: "client", role: "client" };
      expect((await CONFERENCE(jsonReq(client, doc()), params)).status).toBe(403);
      expect((await RELEASE(jsonReq(client, releaseBody), releaseParams)).status).toBe(
        403,
      );
      await expect(listExternalReleases(ownerB, e.id, signed.id)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    });

    describe("follow-up P4: complementares previstos, modalidade e nome do examinador", () => {
      /** Plano aprovado com audiometria (0281) prevista para o GES/função do funcionário A. */
      const approvedPlan = async () => {
        await admin`update risks set noxious_agent_code='02.01.001' where id=${I.riskA}`;
        const source = await registerMedicalRiskSource(owner, I.companyA, {
          kind: "internal",
          pgrId: I.pgrA,
        });
        await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
        const plan = await createDraft(staff, I.companyA);
        const [item] = (await getPlan(staff, plan.id)).items;
        expect(item.procedureCode).toBe("0281");
        await decideItem(coordinator, plan.id, item.id, {
          decision: "kept",
          periodicity: "Admissional, anual e demissional",
        });
        await approve(coordinator, plan.id, { note: "Aprovação fictícia." });
      };
      const periodic = () => exam({ examType: "periodic" });
      const periodicDoc = (overrides: Record<string, string> = {}) =>
        doc({ docExamType: "periodic", ...overrides });

      it("complementar previsto não registrado ou com resultado pendente BLOQUEIA o registro (422); realizado confere", async () => {
        await approvedPlan();
        // Não registrado: recusado; o ASO fica pendente até o exame ser realizado (P3).
        const missing = await periodic();
        await expect(
          registerSignedAso(staff, missing.id, periodicDoc(), pdf("m")),
        ).rejects.toMatchObject({
          code: "VALIDATION",
          message: expect.stringMatching(/0281 Audiometria.*não registrado neste exame/),
        });
        await expect(
          previewExternalConference(staff, missing.id, periodicDoc()),
        ).resolves.toMatchObject({
          canRegister: false,
          divergences: [
            expect.objectContaining({ field: "complementary", kind: "registration" }),
          ],
        });
        expect(await count(missing.id)).toBe(0);
        await expect(
          registerDelivery(staff, missing.id, delivery, null),
        ).rejects.toMatchObject({ code: "VALIDATION" });

        // Registrado com resultado pendente: também recusado.
        const resultPending = await periodic();
        await addProcedure(staff, resultPending.id, {
          code: "0281",
          performedAt: "2026-10-19",
          resultStatus: "pending",
        });
        await expect(
          registerSignedAso(staff, resultPending.id, periodicDoc(), pdf("r")),
        ).rejects.toMatchObject({
          code: "VALIDATION",
          message: expect.stringMatching(/registrado com resultado pendente/),
        });
        expect(await count(resultPending.id)).toBe(0);

        // Realizado com resultado disponível e interpretado como normal pelo médico: conferido.
        // (Sem interpretação, seria pendência clínica — conservador.)
        const done = await periodic();
        await addProcedure(coordinator, done.id, {
          code: "0281",
          performedAt: "2026-10-19",
          resultInterpretation: "normal",
        });
        expect(
          await registerSignedAso(staff, done.id, periodicDoc(), pdf("d")),
        ).toMatchObject({
          externalStatus: "conferred",
          effective: true,
          clinicalPendencies: [],
        });
      });

      it("alterado → pendente → liberado; a liberação recusa se um complementar previsto voltar a ficar pendente", async () => {
        await approvedPlan();
        const e = await periodic();
        const proc = await addProcedure(coordinator, e.id, {
          code: "0281",
          performedAt: "2026-10-19",
          resultInterpretation: "altered",
        });
        const signed = await registerSignedAso(staff, e.id, periodicDoc(), pdf("x"));
        expect(signed).toMatchObject({
          externalStatus: "pending_clinical_release",
          effective: false,
        });
        await expect(registerDelivery(staff, e.id, delivery, null)).rejects.toMatchObject(
          {
            code: "VALIDATION",
          },
        );
        // O resultado voltou a pendente: não há liberação até o exame ser concluído.
        await admin`update health_exam_procedures set result_status='pending', result_interpretation=null where id=${proc.id}`;
        await expect(
          releaseNow(coordinator, e.id, signed.id, justification),
        ).rejects.toMatchObject({
          code: "VALIDATION",
          message: expect.stringMatching(
            /complementar previsto 0281.*resultado pendente/,
          ),
        });
        await admin`update health_exam_procedures set result_status='available', result_interpretation='altered' where id=${proc.id}`;
        await releaseNow(coordinator, e.id, signed.id, justification);
        expect(await current(e.id)).toMatchObject({
          externalStatus: "clinically_released",
          effective: true,
        });
        await expect(
          registerDelivery(staff, e.id, delivery, null),
        ).resolves.toMatchObject({
          kind: "made_available",
        });
      });

      it("complementares gravados vêm da releitura com o exame travado, não da leitura antes do upload", async () => {
        await approvedPlan();
        // Antes do upload: audiometria não registrada (a leitura prévia recusaria). Durante o
        // upload, o resultado é registrado; a releitura travada já não vê pendência.
        const resolved = await periodic();
        await expect(
          previewExternalConference(staff, resolved.id, periodicDoc()),
        ).resolves.toMatchObject({ canRegister: false });
        // A leitura antes do upload recusa: nada a registrar.
        await expect(
          registerSignedAso(staff, resolved.id, periodicDoc(), pdf("a0")),
        ).rejects.toMatchObject({ code: "VALIDATION" });
        expect(putSignedAsoObject).not.toHaveBeenCalled();

        // Sem pendência antes do upload; durante, o resultado volta a pendente: recusado.
        const reopened = await periodic();
        await addProcedure(staff, reopened.id, {
          code: "0281",
          performedAt: "2026-10-19",
        });
        (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
          await admin`update health_exam_procedures set result_status='pending' where health_exam_id=${reopened.id}`;
        });
        await expect(
          registerSignedAso(staff, reopened.id, periodicDoc(), pdf("b")),
        ).rejects.toMatchObject({
          code: "VALIDATION",
          message: expect.stringMatching(/registrado com resultado pendente/),
        });
        expect(await count(reopened.id)).toBe(0);

        // Normal antes do upload; durante, passa a alterado: registrado como pendência clínica.
        const flipped = await periodic();
        await addProcedure(coordinator, flipped.id, {
          code: "0281",
          performedAt: "2026-10-19",
          resultInterpretation: "normal",
        });
        (putSignedAsoObject as jest.Mock).mockImplementationOnce(async () => {
          await admin`update health_exam_procedures set result_interpretation='altered' where health_exam_id=${flipped.id}`;
        });
        const signed = await registerSignedAso(
          staff,
          flipped.id,
          periodicDoc(),
          pdf("c"),
        );
        expect(signed).toMatchObject({
          externalStatus: "pending_clinical_release",
          clinicalPendencies: [expect.objectContaining({ field: "alteredResult" })],
        });
        const [row] =
          await admin`select clinical_release_required from aso_signed_documents where id=${signed.id}`;
        expect(row.clinical_release_required).toBe(true);
      });

      it("exame clínico remoto: recusado (não liberável); sem modalidade: pede o preenchimento; gatilho também", async () => {
        const remote = await exam({ clinicalExamModality: "remote" });
        await expect(
          registerSignedAso(staff, remote.id, doc(), pdf()),
        ).rejects.toMatchObject({
          code: "VALIDATION",
          message: expect.stringMatching(/telemedicina.*não pode ser liberado/),
        });
        const legacy = await exam({ clinicalExamModality: null });
        await expect(
          registerSignedAso(staff, legacy.id, doc(), pdf()),
        ).rejects.toMatchObject({
          code: "VALIDATION",
          message: expect.stringMatching(/Informe a modalidade/),
        });
        // Recusado antes do upload; nada é gravado.
        expect(putSignedAsoObject).not.toHaveBeenCalled();
        expect(await count(remote.id)).toBe(0);
        await expect(
          previewExternalConference(staff, remote.id, doc()),
        ).resolves.toMatchObject({
          canRegister: false,
          clinicalReleaseRequired: false,
          modalityProblem: expect.stringMatching(/telemedicina/),
        });
        await expect(
          runtime.begin(async (tx) => {
            await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'staff', true)`;
            await tx`insert into aso_signed_documents (id, org_id, company_id, health_exam_id, origin, signature_method,
              verification_reference, signer_name, signer_registration, signer_uf, conclusion, signed_on, storage_path,
              file_sha256, size_bytes, registered_by, doc_worker_name, doc_worker_cpf, doc_company_cnpj, doc_exam_type,
              doc_exam_date)
            values (gen_random_uuid(), 'org_a', ${I.companyA}, ${remote.id}, 'external_clinic', 'handwritten', 'Forjado fictício',
              'Dra. Clínica Externa Fictícia', '88001', 'PI', 'fit', '2026-10-21', ${"org_a/x/" + Math.random()},
              ${"f".repeat(64)}, 10, 'staff', 'Func A', '12345678901', '11222333000181', 'admissional', '2026-10-20')`;
          }),
        ).rejects.toMatchObject({ code: "23514" });
        expect(await count(remote.id)).toBe(0);
      });

      it("nome do examinador diferente com CRM/UF conferindo: só aviso na conferência; registro aceito", async () => {
        const e = await exam();
        const other = doc({ signerName: "Dr. Nome Diferente Fictício" });
        const preview = await previewExternalConference(staff, e.id, other);
        expect(preview).toMatchObject({
          canRegister: true,
          clinicalReleaseRequired: false,
          divergences: [],
          warnings: [
            expect.objectContaining({
              field: "examinerName",
              expected: "Dra. Clínica Externa Fictícia",
              found: "Dr. Nome Diferente Fictício",
            }),
          ],
        });
        // Mesmo nome com acento/maiúscula diferentes: sem aviso.
        expect(
          (
            await previewExternalConference(
              staff,
              e.id,
              doc({ signerName: "DRA. CLINICA EXTERNA FICTICIA" }),
            )
          ).warnings,
        ).toEqual([]);
        await expect(registerSignedAso(staff, e.id, other, pdf())).resolves.toMatchObject(
          {
            externalStatus: "conferred",
            effective: true,
          },
        );
      });
    });
  },
);
