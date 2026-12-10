/**
 * S-2220 a partir do ASO assinado (NOB-140) contra Postgres efêmero. Storage simulado; banco, RLS
 * e XSD oficial (vendorizado, validação local) são reais. Nada é assinado nem transmitido:
 * - ASO assinado vigente e efetivo → XML válido no XSD + rascunho em `esocial_events` ligado ao
 *   documento assinado (o painel mostra o funcionário);
 * - dado obrigatório ausente (matrícula, ordem da audiometria) → 422 com a lista; nada gravado;
 * - ASO substituído e ASO desatualizado → 422; o rascunho do ASO substituído some ao gerar o novo;
 * - fluxo B com pendência de liberação clínica → 422;
 * - idempotência: gerar de novo substitui o rascunho (mesmo evento); fora de rascunho, recusa;
 * - REST: outro tenant 404, perfil cliente 403. Dados fictícios.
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
import { listEvents } from "@/shared/db/repositories/esocial-events";
import { registerSignedAso } from "@/shared/server/medicine/aso-signed-core";
import { addProcedure } from "@/shared/server/medicine/aso-core";
import {
  generateS2220FromSignedAso,
  getS2220ForSignedAso,
} from "@/shared/server/esocial/s2220-core";
import {
  GET as S2220_GET,
  POST as S2220_POST,
} from "@/app/api/v1/health-exams/[id]/signed-asos/[signedId]/s2220/route";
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
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000071";
const EXTERNAL_EXAMINER = "aaaaaaaa-0000-4000-8000-000000000072";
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('ext','x@example.test'),('client','c@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','org:member'),('org_a','doctor','collaborator'),('org_a','ext','collaborator'),('org_a','client','org:client'),('org_b','owner-b','owner')`;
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
    // GET: o evento atual, revalidado no XSD vigente.
    await expect(getS2220ForSignedAso(staff, examId, signedId)).resolves.toMatchObject({
      eventId: result.eventId,
      status: "draft",
      xml: result.xml,
      problems: [],
    });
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

  it("ASO substituído → 422; o rascunho dele some ao gerar o do ASO vigente", async () => {
    const { examId, signedId: first } = await signedAso();
    await generateS2220FromSignedAso(staff, examId, first, {});
    expect(await events(first)).toHaveLength(1);
    const second = await registerSignedAso(
      staff,
      examId,
      doc({ replacesId: first, replaceReason: "Via corrigida pela clínica fictícia." }),
      pdf("segunda via"),
    );
    await expect(
      generateS2220FromSignedAso(staff, examId, first, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      fields: { "aso.replaced": expect.any(String) },
    });
    await generateS2220FromSignedAso(staff, examId, second.id, {});
    expect(await events(first)).toHaveLength(0);
    expect(await events(second.id)).toHaveLength(1);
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
    // Concorrência: duas gerações ao mesmo tempo continuam com um evento só (lock por ASO).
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
