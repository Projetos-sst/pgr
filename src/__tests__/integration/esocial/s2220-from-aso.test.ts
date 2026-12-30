/**
 * S-2220 a partir do ASO assinado (NOB-140) contra Postgres efêmero. Storage simulado; banco, RLS
 * e XSD oficial (vendorizado, validação local) são reais. Nada é assinado nem transmitido:
 * - ASO assinado vigente e efetivo → XML válido no XSD + rascunho em `esocial_events` ligado ao
 *   documento assinado (o painel mostra o funcionário);
 * - dado obrigatório ausente (matrícula, ordem da audiometria) → 422 com a lista; nada gravado;
 * - ASO substituído e ASO desatualizado → 422; o registro do substituto (fluxos A e B) apaga, na
 *   mesma transação, o RASCUNHO do S-2220 do substituído; evento fora de rascunho fica, e gerar o
 *   do substituto recusa (seria retificação); a conferência é refeita na transação que grava;
 * - fluxo B com pendência de liberação clínica → 422;
 * - idempotência: gerar de novo substitui o rascunho (mesmo evento); fora de rascunho, recusa;
 * - admissional depois de outro S-2220 do funcionário → 422;
 * - XSD recusou → 200 com `eventId: null`, nada gravado;
 * - REST: outro tenant 404, documento de outro exame 404, perfil cliente 403. Dados fictícios.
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
jest.mock("@/shared/integrations/esocial/s2220-xsd", () => {
  const actual = jest.requireActual("@/shared/integrations/esocial/s2220-xsd");
  return { ...actual, validateS2220Xml: jest.fn(actual.validateS2220Xml) };
});
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { validateS2220Xml } from "@/shared/integrations/esocial/s2220-xsd";
import {
  putSignedAsoObject,
  removeDocumentObject,
} from "@/shared/integrations/storage/documents-storage";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { listEvents, sendBatch } from "@/shared/db/repositories/esocial-events";
import {
  loadS2220InputStamp,
  saveS2220Draft,
} from "@/shared/db/repositories/esocial-s2220";
import { loadAsoExamFactsStamp } from "@/shared/db/repositories/aso";
import { registerSignedAso } from "@/shared/server/medicine/aso-signed-core";
import { addProcedure, generateDocument } from "@/shared/server/medicine/aso-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  generateS2220FromSignedAso,
  getS2220ForSignedAso,
} from "@/shared/server/esocial/s2220-core";
import {
  GET as S2220_GET,
  POST as S2220_POST,
} from "@/app/api/v1/health-exams/[id]/signed-asos/[signedId]/s2220/route";
import { POST as GENERIC_POST } from "@/app/api/v1/esocial-events/route";
import { GET as GENERIC_GET } from "@/app/api/v1/esocial-events/[id]/route";
import { POST as BATCH_POST } from "@/app/api/v1/esocial-batches/route";
import {
  generateEsocialXmlReport,
  generateGenericEvent,
} from "@/shared/server/esocial/esocial-events-core";
import {
  linkByInvitation as link,
  verifyIdentityForTest,
} from "../_helpers/professional-link";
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
const coordinator: TenantContext = { ...owner, userId: "doctor", role: "collaborator" };
const examiner: TenantContext = { ...owner, userId: "examiner", role: "collaborator" };
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000071";
const EXTERNAL_EXAMINER = "aaaaaaaa-0000-4000-8000-000000000072";
/** Examinador do fluxo A (prévia assinada pelo médico do exame, conta vinculada). */
const EXAMINER = "aaaaaaaa-0000-4000-8000-000000000073";
/** CPF fictício com dígitos verificadores válidos (o eSocial recusa CPF inválido). */
const CPF = "52998224725";

const pdf = (text = "ASO externo fictício") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "aso.pdf", { type: "application/pdf" });

/** ASO de clínica externa que confere com o exame padrão (admissional, 2026-10-20, apto). */
const doc = (overrides: Record<string, string> = {}) => ({
  origin: "external_clinic",
  signatureMethod: "handwritten",
  verificationReference: "Original físico na pasta fictícia 9",
  signerName: "Dra. Clínica Externa Fictícia",
  signerRegistration: "88.001",
  signerUf: "PI",
  conclusion: "fit",
  signedOn: "2026-10-21",
  docWorkerName: "Func A",
  docWorkerCpf: CPF,
  docCompanyCnpj: "11.222.333/0001-81",
  docExamType: "admissional",
  docExamDate: "2026-10-20",
  ...overrides,
});

const req = (ctx: TenantContext, method: "GET" | "POST", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/health-exams", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string, signedId: string) => ({
  params: Promise.resolve({ id, signedId }),
});

(enabled ? describe : describe.skip)("S-2220 a partir do ASO assinado (NOB-140)", () => {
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('ext','x@example.test'),('client','c@example.test'),('examiner','e@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','ext','collaborator'),('org_a','client','org:client'),('org_a','examiner','collaborator'),('org_b','owner-b','owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '70001', 'physician', 'MA', '961', 'internal', 'active'),
      (${EXTERNAL_EXAMINER}, 'org_a', 'Dra. Clínica Externa Fictícia', '88001', 'physician', 'PI', null, 'external', 'active'),
      (${EXAMINER}, 'org_a', 'Dr. Examinador Fictício', '70002', 'physician', 'MA', null, 'external', 'active')`;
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
    await admin`update employees set cpf = ${CPF}, registration = 'MAT-A-001' where id = ${I.employeeA}`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  const exam = () =>
    createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXTERNAL_EXAMINER,
      examType: "admissional",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1]);
  /** Exame com ASO externo conferido e efetivo. */
  const signedAso = async () => {
    const e = await exam();
    const signed = await registerSignedAso(staff, e.id, doc(), pdf());
    return { examId: e.id, signedId: signed.id };
  };
  const events = (signedId: string) =>
    admin`select id, status, payload, event_type, reference_id from esocial_events where org_id = 'org_a' and reference_id = ${signedId}`;
  /** Evento S-2220 gravado direto no banco (situação qualquer), ligado ao ASO assinado. */
  const seedEvent = (signedId: string, status: string, payload = "<eSocial/>") =>
    admin`insert into esocial_events (org_id, event_type, reference_id, payload, status)
      values ('org_a', 'S-2220', ${signedId}, ${payload}, ${status})`;
  /** Substituto do ASO externo (fluxo B), conferindo com o mesmo exame. */
  const replaceExternal = (examId: string, replacesId: string) =>
    registerSignedAso(
      staff,
      examId,
      doc({ replacesId, replaceReason: "Via corrigida pela clínica fictícia." }),
      pdf("segunda via"),
    );

  it("ASO assinado vigente e efetivo: XML válido no XSD e rascunho ligado ao documento", async () => {
    const { examId, signedId } = await signedAso();
    const result = await generateS2220FromSignedAso(staff, examId, signedId, {});
    expect(result).toMatchObject({
      problems: [],
      status: "draft",
      eventId: expect.any(String),
      schemaVersion: expect.stringContaining("v_S_01_03_00"),
    });
    expect(result.xml).toContain("<tpExameOcup>0</tpExameOcup>");
    expect(result.xml).toContain("<dtAso>2026-10-21</dtAso><resAso>1</resAso>");
    expect(result.xml).toContain(
      `<cpfTrab>${CPF}</cpfTrab><matricula>MAT-A-001</matricula>`,
    );
    expect(result.xml).toContain("<nrInsc>11222333</nrInsc>");
    expect(result.xml).toContain(
      "<medico><nmMed>Dra. Clínica Externa Fictícia</nmMed><nrCRM>88001</nrCRM><ufCRM>PI</ufCRM></medico>",
    );
    expect(result.xml).toContain(
      "<respMonit><nmResp>Dra. Coordenadora Fictícia</nmResp><nrCRM>70001</nrCRM><ufCRM>MA</ufCRM></respMonit>",
    );
    // Sem config do eSocial: homologação (produção restrita), nunca produção presumida.
    expect(result.xml).toContain("<tpAmb>2</tpAmb>");
    const rows = await events(signedId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: result.eventId,
      status: "draft",
      event_type: "S-2220",
      payload: result.xml,
    });
    // O painel do eSocial mostra o funcionário do exame do documento.
    const listed = await listEvents("org_a", { eventType: "S-2220" });
    expect(listed.rows).toEqual([
      expect.objectContaining({ id: result.eventId, employeeName: "Func A" }),
    ]);
    // GET: o evento atual como está gravado (o XSD roda só na geração, sem revalidar).
    const current = await getS2220ForSignedAso(staff, examId, signedId);
    expect(current).toMatchObject({
      eventId: result.eventId,
      status: "draft",
      xml: result.xml,
    });
    expect(current).not.toHaveProperty("problems");
    expect(validateS2220Xml).toHaveBeenCalledTimes(1);
    // Id único: ID + tpInsc + raiz do CNPJ com zeros + data/hora + sequencial de 5 dígitos.
    expect(result.xml).toMatch(/<evtMonit Id="ID111222333000000\d{19}">/);
  });

  it("complementares: audiometria exige a ordem informada; com ela, ordExame e exame no XML", async () => {
    const e = await exam();
    // Interpretação normal registrada pela coordenadora (sem pendência clínica no fluxo B).
    const audiometry = await addProcedure(coordinator, e.id, {
      code: "0281",
      performedAt: "2026-10-19",
      resultInterpretation: "normal",
    });
    const signed = await registerSignedAso(staff, e.id, doc(), pdf());
    const error = (await generateS2220FromSignedAso(staff, e.id, signed.id, {}).catch(
      (err: unknown) => err,
    )) as { code: string; fields: Record<string, string> };
    expect(error).toMatchObject({ code: "VALIDATION" });
    expect(Object.keys(error.fields)).toEqual([`procedure.${audiometry.id}.ordExame`]);
    expect(await events(signed.id)).toHaveLength(0);
    const result = await generateS2220FromSignedAso(staff, e.id, signed.id, {
      audiometryOrders: [{ procedureId: audiometry.id, order: "sequential" }],
    });
    expect(result.problems).toEqual([]);
    expect(result.xml).toContain(
      "<exame><dtExm>2026-10-19</dtExm><procRealizado>0281</procRealizado><ordExame>2</ordExame></exame>",
    );
    // A interpretação do resultado (dado clínico) não vai para o evento.
    expect(result.xml).not.toContain("indResult");
  });

  it("dado obrigatório ausente (matrícula) → 422 com a lista; nada gravado", async () => {
    const { examId, signedId } = await signedAso();
    await admin`update employees set registration = null where id = ${I.employeeA}`;
    await expect(
      generateS2220FromSignedAso(staff, examId, signedId, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "employee.registration": expect.stringMatching(/matrícula/) },
    });
    expect(await events(signedId)).toHaveLength(0);
  });

  it("fluxo B: o registro do substituto apaga o rascunho do substituído; a conferência é refeita na gravação", async () => {
    const { examId, signedId: first } = await signedAso();
    const generated = await generateS2220FromSignedAso(staff, examId, first, {});
    expect(await events(first)).toHaveLength(1);
    const second = await replaceExternal(examId, first);
    // Mesma transação do registro: o rascunho do substituído já não existe.
    expect(await events(first)).toHaveLength(0);
    await expect(
      generateS2220FromSignedAso(staff, examId, first, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "aso.replaced": expect.any(String) },
    });
    // Gravação com a conferência prévia já feita (substituto registrado no meio): a transação
    // travada pelo exame confere de novo e recusa, sem gravar.
    await expect(
      saveS2220Draft(staff, {
        examId,
        signedAsoId: first,
        payload: generated.xml,
        eventId: generated.eventId!,
        factsStamp: await loadAsoExamFactsStamp(staff, examId),
        inputStamp: (await loadS2220InputStamp(staff, examId, first))!,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "aso.replaced": expect.any(String) },
    });
    expect(await events(first)).toHaveLength(0);
    await generateS2220FromSignedAso(staff, examId, second.id, {});
    expect(await events(second.id)).toHaveLength(1);
  });

  it("A2: rascunho anterior à mudança do exame fica marcado desatualizado (GET stale), sem ser apagado; a gravação relê o exame na transação travada", async () => {
    const { examId, signedId } = await signedAso();
    const generated = await generateS2220FromSignedAso(staff, examId, signedId, {});
    expect(await getS2220ForSignedAso(staff, examId, signedId)).toMatchObject({
      status: "draft",
      stale: false,
      staleReasons: [],
    });
    const stampBefore = await loadAsoExamFactsStamp(staff, examId);
    const inputStampBefore = (await loadS2220InputStamp(staff, examId, signedId))!;

    // (b) Edição do exame entre a conferência e a gravação que não desatualiza o ASO externo
    // (complementar normal novo): o carimbo relido na transação difere → recusa, nada gravado.
    await addProcedure(coordinator, examId, {
      code: "0693",
      performedAt: "2026-10-19",
      resultInterpretation: "normal",
    });
    await expect(
      saveS2220Draft(staff, {
        examId,
        signedAsoId: signedId,
        payload: "<eSocial>alterado</eSocial>",
        eventId: generated.eventId!,
        factsStamp: stampBefore,
        inputStamp: inputStampBefore,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "exam.changed": expect.any(String) },
    });
    expect((await events(signedId))[0].payload).toBe(generated.xml);
    // O complementar normal novo não desatualiza o ASO externo, mas é dado de entrada do S-2220: o
    // carimbo gravado com o rascunho difere do de hoje → `stale`, com o motivo.
    expect(await getS2220ForSignedAso(staff, examId, signedId)).toMatchObject({
      status: "draft",
      stale: true,
      staleReasons: [expect.objectContaining({ code: "exam.changed_after_generation" })],
    });
    // Gerado de novo com os dados de hoje: em dia.
    await generateS2220FromSignedAso(staff, examId, signedId, {});
    expect(await getS2220ForSignedAso(staff, examId, signedId)).toMatchObject({
      stale: false,
      staleReasons: [],
    });
    const regenerated = (await events(signedId))[0].payload as string;

    // (a) Data do exame muda depois da geração: o ASO fica desatualizado. O rascunho continua
    // gravado (não é apagado em silêncio), mas o GET o marca `stale` com o motivo.
    await admin`update health_exams set performed_at='2026-10-19' where id=${examId}`;
    const stale = await getS2220ForSignedAso(staff, examId, signedId);
    expect(stale).toMatchObject({
      status: "draft",
      xml: regenerated,
      stale: true,
      staleReasons: expect.arrayContaining([
        expect.objectContaining({ code: "aso.outdated" }),
        expect.objectContaining({ code: "exam.changed_after_generation" }),
      ]),
    });
    expect(await events(signedId)).toHaveLength(1);
    const rest = await S2220_GET(req(staff, "GET"), params(examId, signedId));
    expect(rest.status).toBe(200);
    expect(await rest.json()).toMatchObject({ stale: true });
    // Gravação com o carimbo de HOJE (sem corrida): a desatualização do fluxo B é refeita na
    // transação travada e recusa (antes, só a conferência prévia a via).
    await expect(
      saveS2220Draft(staff, {
        examId,
        signedAsoId: signedId,
        payload: "<eSocial>alterado</eSocial>",
        eventId: generated.eventId!,
        factsStamp: await loadAsoExamFactsStamp(staff, examId),
        inputStamp: (await loadS2220InputStamp(staff, examId, signedId))!,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "aso.outdated": expect.any(String) },
    });
    expect((await events(signedId))[0].payload).toBe(regenerated);
  });

  it("Q-02/Q-03: o carimbo v2 cobre os fatos do XML e só eles; v1 legado segue a regra antiga", async () => {
    const { examId, signedId } = await signedAso();
    const generated = await generateS2220FromSignedAso(staff, examId, signedId, {});
    const stored = async () =>
      (
        await admin`select input_stamp from esocial_events where reference_id = ${signedId}`
      )[0].input_stamp as string;
    const generatedStamp = await stored();
    expect(generatedStamp).toMatch(/^s2220-v2:[0-9a-f]{64}$/);
    const staleNow = async () => (await getS2220ForSignedAso(staff, examId, signedId))!;
    expect(await staleNow()).toMatchObject({ stale: false, staleReasons: [] });

    // Q-03: exame posterior do trabalhador na mesma empresa, com complementar, não vai ao XML deste
    // S-2220: o rascunho segue em dia (antes, o carimbo incluía os complementares de todos os
    // outros exames e o marcava desatualizado).
    const later = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXTERNAL_EXAMINER,
      examType: "periodic",
      performedAt: "2026-11-05",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1]);
    await addProcedure(coordinator, later.id, {
      code: "0693",
      performedAt: "2026-11-04",
      resultInterpretation: "altered",
    });
    expect(await staleNow()).toMatchObject({ stale: false, staleReasons: [] });

    // Q-02: fatos do XML fora do carimbo antigo — matrícula, ambiente e coordenador (respMonit).
    const changed = {
      stale: true,
      staleReasons: [expect.objectContaining({ code: "exam.changed_after_generation" })],
    };
    await admin`update employees set registration = 'MAT-A-002' where id = ${I.employeeA}`;
    expect(await staleNow()).toMatchObject(changed);
    // Gravação com a conferência feita antes da mudança da matrícula: o carimbo v2 é recalculado
    // na transação travada e recusa (o carimbo dos fatos do ASO não mudou).
    await expect(
      saveS2220Draft(staff, {
        examId,
        signedAsoId: signedId,
        payload: generated.xml,
        eventId: generated.eventId!,
        factsStamp: await loadAsoExamFactsStamp(staff, examId),
        inputStamp: generatedStamp,
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "exam.changed": expect.any(String) },
    });
    expect(await stored()).toBe(generatedStamp);
    await admin`update employees set registration = 'MAT-A-001' where id = ${I.employeeA}`;
    expect(await staleNow()).toMatchObject({ stale: false });
    await admin`insert into esocial_config (org_id, environment) values ('org_a', 'production')`;
    expect(await staleNow()).toMatchObject(changed);
    await admin`delete from esocial_config where org_id = 'org_a'`;
    expect(await staleNow()).toMatchObject({ stale: false });
    await admin`update medicos set name = 'Dra. Coordenadora Fictícia Renomeada' where id = ${COORDINATOR}`;
    expect(await staleNow()).toMatchObject(changed);
    await admin`update medicos set name = 'Dra. Coordenadora Fictícia' where id = ${COORDINATOR}`;
    expect(await staleNow()).toMatchObject({ stale: false });
    // NOB-162: troca material do nome invalidou a verificação da coordenadora (restaurar não
    // reativa); nova verificação para os atos clínicos abaixo.
    await verifyIdentityForTest(coordinator.tenantId, COORDINATOR, coordinator.userId);

    // Legado: rascunho com carimbo v1 (fatos do ASO, 0106) é comparado pela regra antiga, nunca
    // recalculado em silêncio pela nova.
    await admin`update esocial_events set input_stamp = ${await loadAsoExamFactsStamp(staff, examId)} where reference_id = ${signedId}`;
    expect(await staleNow()).toMatchObject({ stale: false });
    await addProcedure(coordinator, later.id, {
      code: "0281",
      performedAt: "2026-11-04",
      resultInterpretation: "normal",
    });
    expect(await staleNow()).toMatchObject(changed);
  });

  it("C-08: o caminho genérico não gera S-2220, lê com módulo e `stale`, e o lote passa pela regra central", async () => {
    const { examId, signedId } = await signedAso();
    const generated = await generateS2220FromSignedAso(staff, examId, signedId, {});
    const eventId = generated.eventId!;
    const generic = (ctx: TenantContext, method: "GET" | "POST", body?: unknown) =>
      new NextRequest("http://localhost/api/v1/esocial-events", {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: {
          "content-type": "application/json",
          "x-dev-tenant": ctx.tenantId,
          "x-dev-user": ctx.userId,
          "x-dev-role": ctx.role,
        },
      });
    const byId = (id: string) => ({ params: Promise.resolve({ id }) });

    // Geração genérica de S-2220: recusada (REST 422 e núcleo); outros tipos seguem.
    const s2220Input = { cpf: CPF, dataAso: "2026-10-20", resultado: "apto" };
    const refused = await GENERIC_POST(
      generic(staff, "POST", { type: "S-2220", input: s2220Input }),
    );
    expect(refused.status).toBe(422);
    await expect(generateGenericEvent(staff, "S-2220", s2220Input)).rejects.toMatchObject(
      {
        code: "VALIDATION",
      },
    );
    expect(
      (
        await admin`select count(*)::int as n from esocial_events where event_type = 'S-2220'`
      )[0].n,
    ).toBe(1);
    const malformed = await GENERIC_POST(
      new NextRequest("http://localhost/api/v1/esocial-events", {
        method: "POST",
        body: "{ não é JSON",
        headers: generic(staff, "POST").headers,
      }),
    );
    expect(malformed.status).toBe(422);

    // Leitura genérica: XML com `stale`; dado do XML mudou → stale com o motivo.
    const read = async (ctx = staff) => GENERIC_GET(generic(ctx, "GET"), byId(eventId));
    let res = await read();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: eventId,
      stale: false,
      payload: generated.xml,
    });
    await admin`update employees set registration = 'MAT-A-009' where id = ${I.employeeA}`;
    res = await read();
    expect(await res.json()).toMatchObject({
      stale: true,
      staleReasons: [expect.objectContaining({ code: "exam.changed_after_generation" })],
    });
    expect(await generateEsocialXmlReport(staff)).toContain(
      "XML omitido: rascunho desatualizado",
    );
    await admin`update employees set registration = 'MAT-A-001' where id = ${I.employeeA}`;
    expect(await generateEsocialXmlReport(staff)).toContain(generated.xml);
    expect((await read(client)).status).toBe(403);
    expect((await read(ownerB)).status).toBe(404);

    // Revisão F9 (P0): sem transmissão contratada, o lote é recusado antes de tudo, nada muda, e o
    // S-2220 continua exportável como XML de rascunho (leitura e relatório).
    delete process.env.ESOCIAL_TRANSMISSION;
    await expect(sendBatch(staff, [eventId])).rejects.toMatchObject({
      code: "ESOCIAL_NOT_CONTRACTED",
    });
    expect((await read()).status).toBe(200);
    expect(await generateEsocialXmlReport(staff)).toContain(generated.xml);
    // As regras do S-2220 no lote abaixo rodam na simulação local, ligada explicitamente.
    process.env.ESOCIAL_TRANSMISSION = "simulation";

    // Lote: S-2220 sem carimbo v2 (legado do caminho genérico) recusa o lote inteiro.
    const [legacy] =
      await admin`insert into esocial_events (org_id, event_type, reference_id, payload, status)
      values ('org_a', 'S-2220', ${signedId}, '<eSocial>legado</eSocial>', 'pending') returning id`;
    const [other] =
      await admin`insert into esocial_events (org_id, event_type, payload, status)
      values ('org_a', 'S-2210', '<eSocial>cat</eSocial>', 'pending') returning id`;
    await expect(sendBatch(staff, [legacy.id, other.id])).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "s2220.not_verifiable": expect.any(String) },
    });
    const batch = await BATCH_POST(generic(staff, "POST", { eventIds: [legacy.id] }));
    expect(batch.status).toBe(422);
    expect(
      (
        await admin`select status from esocial_events where id in (${legacy.id}, ${other.id})`
      ).map((r) => r.status),
    ).toEqual(["pending", "pending"]);
    await admin`delete from esocial_events where id = ${legacy.id}`;

    // Evento conferido promovido a `pending` (fluxo futuro): os dados mudaram → recusa; em dia → vai.
    await admin`update esocial_events set status = 'pending' where id = ${eventId}`;
    await admin`update employees set registration = 'MAT-A-009' where id = ${I.employeeA}`;
    await expect(sendBatch(staff, [eventId])).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "exam.changed_after_generation": expect.any(String) },
    });
    await admin`update employees set registration = 'MAT-A-001' where id = ${I.employeeA}`;
    await expect(sendBatch(staff, [eventId, other.id])).resolves.toMatchObject({
      count: 2,
    });
    // Revisão F12R: a tela do ASO recebe o protocolo do lote e rotula pela regra única.
    const afterBatch = (await getS2220ForSignedAso(staff, examId, signedId))!;
    expect(afterBatch.status).toBe("sent");
    expect(afterBatch.protocolNumber).toMatch(/^SIMULADO-/);
    // Gerar de novo com o evento além do rascunho: a mensagem nunca diz "Enviado".
    await expect(
      generateS2220FromSignedAso(staff, examId, signedId, {}),
    ).rejects.toMatchObject({
      message: expect.stringContaining('na situação "Simulação"'),
    });

    // Módulo Medicina desligado na empresa: o S-2220 some da leitura e do relatório genéricos.
    await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
    expect((await read()).status).toBe(404);
    const report = await generateEsocialXmlReport(staff);
    expect(report).not.toContain(generated.xml.slice(0, 200));
    expect(report).toContain("XML omitido: sem ASO assinado acessível");
  });

  it("fluxo A: o registro do substituto apaga só o RASCUNHO do S-2220 do substituído", async () => {
    await admin`update risks set noxious_agent_code='02.01.001' where id=${I.riskA}`;
    const source = await registerMedicalRiskSource(owner, I.companyA, {
      kind: "internal",
      pgrId: I.pgrA,
    });
    await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
    await link(owner, EXAMINER, { userId: "examiner", reason: "Examinador fictício." });
    const e = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXAMINER,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "unfit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1]);
    // F2b (0110): o examinador registra o atendimento no prontuário (pré-requisito do fluxo A).
    await recordExaminerNote(admin, e.id);
    const preview = await generateDocument(staff, e.id);
    const fields = {
      origin: "examiner",
      previewDocumentId: preview.id,
      signatureMethod: "icp_brasil",
      verificationReference: "Verificador ITI, relatório fictício 001",
      signerName: "Dr. Examinador Fictício",
      signerRegistration: "70002",
      signerUf: "MA",
      conclusion: "unfit",
      signedOn: "2026-10-21",
    };
    const first = await registerSignedAso(examiner, e.id, fields, pdf("A1"));
    await seedEvent(first.id, "draft");
    await registerSignedAso(
      examiner,
      e.id,
      {
        ...fields,
        replacesId: first.id,
        replaceReason: "Correção fictícia do documento.",
      },
      pdf("A2"),
    );
    expect(await events(first.id)).toHaveLength(0);
  });

  it("evento fora de rascunho do ASO substituído fica; gerar o do substituto recusa (retificação fora do escopo)", async () => {
    const { examId, signedId: first } = await signedAso();
    await seedEvent(first, "pending", "pendente");
    await seedEvent(first, "draft");
    const second = await replaceExternal(examId, first);
    // Só o rascunho saiu; o pendente continua como estava.
    const rows = await events(first);
    expect(rows).toEqual([
      expect.objectContaining({ status: "pending", payload: "pendente" }),
    ]);
    await expect(
      generateS2220FromSignedAso(staff, examId, second.id, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringMatching(/retificação \(indRetif 2 \+ nrRecibo\)/),
      fields: { "event.retification": expect.any(String) },
    });
    expect(await events(second.id)).toHaveLength(0);
    expect(await events(first)).toHaveLength(1);
  });

  it("admissional depois de outro S-2220 do funcionário com dtAso anterior → 422", async () => {
    const { examId, signedId } = await signedAso();
    await generateS2220FromSignedAso(staff, examId, signedId, {});
    const later = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXTERNAL_EXAMINER,
      examType: "admissional",
      performedAt: "2026-11-03",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1]);
    const signed = await registerSignedAso(
      staff,
      later.id,
      doc({ docExamDate: "2026-11-03", signedOn: "2026-11-04" }),
      pdf("admissional 2"),
    );
    await expect(
      generateS2220FromSignedAso(staff, later.id, signed.id, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "aso.admissional_order": expect.stringMatching(/2026-10-21/) },
    });
    expect(await events(signed.id)).toHaveLength(0);
  });

  it("XSD recusou: 200 com os erros e eventId null; nada gravado nem apagado", async () => {
    const { examId, signedId } = await signedAso();
    const first = await generateS2220FromSignedAso(staff, examId, signedId, {});
    (validateS2220Xml as jest.Mock).mockResolvedValueOnce([
      { code: "xsd.1", message: "Erro fictício do esquema." },
    ]);
    const res = await S2220_POST(req(staff, "POST", {}), params(examId, signedId));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      eventId: null,
      status: null,
      problems: [{ code: "xsd.1", message: "Erro fictício do esquema." }],
      xml: expect.stringContaining("<evtMonit"),
    });
    // O rascunho anterior segue intacto (o XML recusado não o substitui).
    const rows = await events(signedId);
    expect(rows).toEqual([
      expect.objectContaining({ id: first.eventId, payload: first.xml }),
    ]);
  });

  it("ASO desatualizado (o exame mudou depois da assinatura) → 422", async () => {
    const { examId, signedId } = await signedAso();
    await admin`update health_exams set aptitude = 'unfit' where id = ${examId}`;
    await expect(
      generateS2220FromSignedAso(staff, examId, signedId, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "aso.outdated": expect.any(String) },
    });
    expect(await events(signedId)).toHaveLength(0);
  });

  it("fluxo B com liberação clínica pendente → 422", async () => {
    const e = await exam();
    await addProcedure(coordinator, e.id, {
      code: "0281",
      performedAt: "2026-10-19",
      resultInterpretation: "altered",
    });
    const signed = await registerSignedAso(staff, e.id, doc(), pdf());
    expect(signed.effective).toBe(false);
    await expect(
      generateS2220FromSignedAso(staff, e.id, signed.id, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "aso.not_effective": expect.stringMatching(/liberação clínica/) },
    });
    expect(await events(signed.id)).toHaveLength(0);
  });

  it("idempotente por ASO: gerar de novo substitui o rascunho; fora de rascunho, recusa", async () => {
    const { examId, signedId } = await signedAso();
    const first = await generateS2220FromSignedAso(staff, examId, signedId, {});
    await admin`update esocial_events set payload = 'antigo' where id = ${first.eventId}`;
    const again = await generateS2220FromSignedAso(staff, examId, signedId, {});
    expect(again.eventId).toBe(first.eventId);
    const rows = await events(signedId);
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toBe(again.xml);
    // Concorrência: duas gerações ao mesmo tempo continuam com um evento só (lock por exame).
    await Promise.all([
      generateS2220FromSignedAso(staff, examId, signedId, {}),
      generateS2220FromSignedAso(staff, examId, signedId, {}),
    ]);
    expect(await events(signedId)).toHaveLength(1);
    // Evento movido para pendente (fora deste fluxo): não é sobrescrito.
    await admin`update esocial_events set status = 'pending', payload = 'pendente' where id = ${first.eventId}`;
    await expect(
      generateS2220FromSignedAso(staff, examId, signedId, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "event.status": expect.stringMatching(/Pendente/) },
    });
    const [row] = await events(signedId);
    expect(row).toMatchObject({ status: "pending", payload: "pendente" });
  });

  it("REST: documento de outro exame do mesmo tenant → 404 no GET e no POST", async () => {
    const { signedId } = await signedAso();
    const other = await exam();
    const post = await S2220_POST(req(staff, "POST", {}), params(other.id, signedId));
    expect(post.status).toBe(404);
    const get = await S2220_GET(req(staff, "GET"), params(other.id, signedId));
    expect(get.status).toBe(404);
    expect(await events(signedId)).toHaveLength(0);
  });

  it("REST: gera (200), lê o atual; outro tenant 404; cliente 403; JSON inválido 422", async () => {
    const { examId, signedId } = await signedAso();
    const created = await S2220_POST(req(staff, "POST", {}), params(examId, signedId));
    expect(created.status).toBe(200);
    const body = await created.json();
    expect(body).toMatchObject({ problems: [], status: "draft" });
    const read = await S2220_GET(req(staff, "GET"), params(examId, signedId));
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ eventId: body.eventId, status: "draft" });

    const crossPost = await S2220_POST(req(ownerB, "POST", {}), params(examId, signedId));
    expect(crossPost.status).toBe(404);
    const crossGet = await S2220_GET(req(ownerB, "GET"), params(examId, signedId));
    expect(crossGet.status).toBe(404);
    await expect(
      generateS2220FromSignedAso(ownerB, examId, signedId, {}),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const forbidden = await S2220_POST(req(client, "POST", {}), params(examId, signedId));
    expect(forbidden.status).toBe(403);
    const forbiddenGet = await S2220_GET(req(client, "GET"), params(examId, signedId));
    expect(forbiddenGet.status).toBe(403);

    const invalid = await S2220_POST(
      new NextRequest("http://localhost/api/v1/health-exams", {
        method: "POST",
        body: "{não é json",
        headers: {
          "content-type": "application/json",
          "x-dev-tenant": staff.tenantId,
          "x-dev-user": staff.userId,
          "x-dev-role": staff.role,
        },
      }),
      params(examId, signedId),
    );
    expect(invalid.status).toBe(422);
    // Nenhuma das recusas mexeu no rascunho.
    expect(await events(signedId)).toHaveLength(1);
  });
});
