/**
 * F6c1 (NOB-110, lacuna 2): empresa inscrita por CAEPF (empregador pessoa física) contra Postgres
 * efêmero. Cadastro por REST (201, 409 do CAEPF repetido, 422 de formato, cliente 403, outro
 * tenant 404) e as CHECKs do banco; conferência do ASO (fluxo A) e prontidão do PCMSO sem bloqueio
 * por CNPJ; ASO externo (fluxo B) conferido pelo CAEPF, com o tipo gravado pelo banco e a função
 * recusando o CNPJ no lugar do CAEPF; S-2220 com `tpInsc` 2 e o CPF do empregador (nada é
 * transmitido); prévia v5 arquivada com o mesmo hash. Dados fictícios.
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
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { asoContentHash, type AsoContent } from "@/shared/domains/medicine/aso";
import { putSignedAsoObject } from "@/shared/integrations/storage/documents-storage";
import { generateS2220FromSignedAso } from "@/shared/server/esocial/s2220-core";
import { getAsoReadiness, getDocument } from "@/shared/server/medicine/aso-core";
import {
  listSignedAsos,
  previewExternalConference,
  registerSignedAso,
} from "@/shared/server/medicine/aso-signed-core";
import { describeDivergence } from "@/shared/domains/medicine/aso-external-conference";
import { getPcmsoReadiness } from "@/shared/server/medicine/pcmso-readiness-core";
import { GET, POST } from "@/app/api/v1/companies/route";
import { GET as GET_ID, PUT as PUT_ID } from "@/app/api/v1/companies/[id]/route";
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
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000c1";
const EXTERNAL_EXAMINER = "aaaaaaaa-0000-4000-8000-0000000000c2";
const CAEPF = "12345678901234";
const EMPLOYER_CPF = "52998224725";
const WORKER_CPF = "11144477735";

const req = (
  ctx: Pick<TenantContext, "tenantId" | "role"> & { userId?: string },
  method = "GET",
  body?: unknown,
) =>
  new NextRequest("http://localhost/api/v1/companies", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId ?? "owner",
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const pdf = () =>
  new File(["%PDF-1.7\nASO externo fictício\n%%EOF"], "aso.pdf", {
    type: "application/pdf",
  });
const externalDoc = (docCompanyCnpj: string) => ({
  origin: "external_clinic",
  signatureMethod: "handwritten",
  verificationReference: "Original físico na pasta fictícia 3",
  signerName: "Dra. Clínica Externa Fictícia",
  signerRegistration: "88.001",
  signerUf: "PI",
  conclusion: "fit",
  signedOn: "2026-10-21",
  docWorkerName: "Func A",
  docWorkerCpf: WORKER_CPF,
  docCompanyCnpj,
  docExamType: "admissional",
  docExamDate: "2026-10-20",
});

(enabled ? describe : describe.skip)("F6c1 — CAEPF (NOB-110)", () => {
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
    await seedPgrBase(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('ext','x@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator'),('org_a','ext','collaborator'),('org_b','owner-b','owner')`;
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
    await admin`update employees set cpf = ${WORKER_CPF}, registration = 'MAT-A-001' where id = ${I.employeeA}`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  /** Empresa A passa a empregador pessoa física: CAEPF escolhido, sem CNPJ. */
  const toCaepf = (employerCpf: string | null = EMPLOYER_CPF) =>
    admin`update companies set cnpj = null, registration_type = 'caepf', caepf = ${CAEPF}, employer_cpf = ${employerCpf} where id = ${I.companyA}`;
  const exam = () =>
    createHealthExam("org_a", {
      employeeId: I.employeeA,
      doctorId: EXTERNAL_EXAMINER,
      examType: "admissional",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1]);

  it("cadastro por REST: CAEPF 201, repetido 409, formato 422, cliente 403, outro tenant 404", async () => {
    const body = {
      razaoSocial: "Produtor Rural Fictício",
      riskGrade: 2,
      registrationType: "caepf",
      caepf: "123.456.789/012-34",
      employerCpf: "529.982.247-25",
    };
    const created = await POST(req(owner, "POST", body));
    expect(created.status).toBe(201);
    const company = await created.json();
    expect(company).toMatchObject({
      registrationType: "caepf",
      caepf: CAEPF,
      employerCpf: EMPLOYER_CPF,
      cnpj: null,
    });
    const dup = await POST(
      req(owner, "POST", { ...body, razaoSocial: "Outro Fictício" }),
    );
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({
      error: {
        code: "DUPLICATE",
        fields: { caepf: "CAEPF já cadastrado neste escritório." },
      },
    });
    const bad = await POST(req(owner, "POST", { ...body, caepf: "123" }));
    expect(bad.status).toBe(422);
    const noCaepf = await POST(req(owner, "POST", { ...body, caepf: "" }));
    expect(noCaepf.status).toBe(422);
    const cpfWithCnpj = await POST(
      req(owner, "POST", { ...body, registrationType: "cnpj", caepf: undefined }),
    );
    expect(cpfWithCnpj.status).toBe(422);
    expect(
      (await POST(req({ tenantId: "org_a", role: "client" }, "POST", body))).status,
    ).toBe(403);
    expect(
      (
        await GET_ID(
          req({ tenantId: "org_b", role: "owner", userId: "owner-b" }),
          params(company.id),
        )
      ).status,
    ).toBe(404);
    // O mesmo CAEPF em outro escritório não colide (unicidade por escritório).
    expect(
      (
        await POST(
          req({ tenantId: "org_b", role: "owner", userId: "owner-b" }, "POST", body),
        )
      ).status,
    ).toBe(201);
    // PUT sem `registrationType` (cliente antigo, só CNPJ): a inscrição atual fica como está.
    const legacy = await PUT_ID(
      req(owner, "PUT", {
        razaoSocial: "Produtor Rural Fictício (renomeado)",
        riskGrade: 2,
        cnpj: "11.444.777/0001-61",
      }),
      params(company.id),
    );
    expect(legacy.status).toBe(200);
    expect(await legacy.json()).toMatchObject({
      razaoSocial: "Produtor Rural Fictício (renomeado)",
      cnpj: "11444777000161",
      registrationType: "caepf",
      caepf: CAEPF,
      employerCpf: EMPLOYER_CPF,
    });
    // CAEPF ou CPF do empregador sem o tipo: 422 (nunca ignorados em silêncio).
    for (const extra of [{ caepf: CAEPF }, { employerCpf: EMPLOYER_CPF }])
      expect(
        (
          await PUT_ID(
            req(owner, "PUT", {
              razaoSocial: "Produtor Rural Fictício",
              riskGrade: 2,
              ...extra,
            }),
            params(company.id),
          )
        ).status,
      ).toBe(422);
    // PUT de volta para CNPJ: o CPF do empregador sai (minimização), o CAEPF fica guardado.
    const back = await PUT_ID(
      req(owner, "PUT", {
        razaoSocial: "Produtor Rural Fictício",
        riskGrade: 2,
        cnpj: "11.444.777/0001-61",
        registrationType: "cnpj",
        caepf: CAEPF,
      }),
      params(company.id),
    );
    expect(back.status).toBe(200);
    expect(await back.json()).toMatchObject({
      registrationType: "cnpj",
      caepf: CAEPF,
      employerCpf: null,
    });
    const list = await (await GET(req(owner))).json();
    expect(list.rows).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: company.id, caepf: CAEPF })]),
    );
  });

  it("banco: CHECK recusa CAEPF escolhido sem número, formato errado e CPF do empregador com CNPJ", async () => {
    const fail = (sql: Promise<unknown>) =>
      expect(sql).rejects.toMatchObject({ code: "23514" });
    await fail(
      admin`update companies set registration_type = 'caepf' where id = ${I.companyA}`,
    );
    await fail(
      admin`update companies set registration_type = 'caepf', caepf = '123' where id = ${I.companyA}`,
    );
    await fail(
      admin`update companies set employer_cpf = ${EMPLOYER_CPF} where id = ${I.companyA}`,
    );
    await fail(
      admin`update companies set registration_type = 'cnae' where id = ${I.companyA}`,
    );
    await toCaepf();
    const [row] =
      await admin`select registration_type, caepf, employer_cpf from companies where id = ${I.companyA}`;
    expect(row).toEqual({
      registration_type: "caepf",
      caepf: CAEPF,
      employer_cpf: EMPLOYER_CPF,
    });
  });

  it("ASO (fluxo A) e prontidão do PCMSO: CAEPF não bloqueia; sem o número do tipo, bloqueia", async () => {
    const e = await exam();
    const blocking = async () =>
      (await getAsoReadiness(staff, e.id)).items
        .filter((i) => i.severity === "blocking")
        .map((i) => i.code);
    const identity = async () =>
      (await getPcmsoReadiness(staff, I.companyA)).items.find(
        (i) => i.code === "company_identity",
      );
    expect(await blocking()).not.toContain("company_document");
    expect(await identity()).toBeUndefined();
    // Reprodução do bloqueio antigo: sem CNPJ, a empresa com CNPJ escolhido bloqueia (igual).
    await admin`update companies set cnpj = null where id = ${I.companyA}`;
    expect(await blocking()).toContain("company_document");
    expect((await identity())?.message).toBe(
      "Informe a razão social e o CNPJ da empresa.",
    );
    await toCaepf();
    expect(await blocking()).not.toContain("company_document");
    expect(await identity()).toBeUndefined();
    const checklist = (await getAsoReadiness(staff, e.id)).checklist.find(
      (c) => c.item === "a",
    );
    expect(checklist?.status).toBe("ok");
  });

  it("ASO externo (fluxo B): confere pelo CAEPF, tipo gravado pelo banco; CNPJ no lugar recusado; S-2220 com o CPF", async () => {
    await toCaepf();
    const e = await exam();
    // Documento com o CNPJ antigo numa empresa inscrita por CAEPF: divergência (app, 422).
    await expect(
      registerSignedAso(staff, e.id, externalDoc("11.222.333/0001-81"), pdf()),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const signed = await registerSignedAso(staff, e.id, externalDoc(CAEPF), pdf());
    const [row] =
      await admin`select doc_company_cnpj, doc_company_registration_type from aso_signed_documents where id = ${signed.id}`;
    expect(row).toEqual({
      doc_company_cnpj: CAEPF,
      doc_company_registration_type: "caepf",
    });
    // A função do banco (gatilhos e policy de entrega) confere pelo tipo.
    const problem = (doc: string) =>
      admin`select public.aso_external_conference_problem('org_a', ${e.id}::uuid, ${I.companyA}::uuid,
        'Func A', ${WORKER_CPF}, ${doc}, 'admissional', '2026-10-20', '88001', 'PI', 'fit') as p`;
    expect((await problem(CAEPF))[0].p).toBeNull();
    expect((await problem("11222333000181"))[0].p).toMatch(/inscrição da empresa/);

    const result = await generateS2220FromSignedAso(staff, e.id, signed.id, {});
    expect(result.problems).toEqual([]);
    expect(result.xml).toContain(
      `<ideEmpregador><tpInsc>2</tpInsc><nrInsc>${EMPLOYER_CPF}</nrInsc></ideEmpregador>`,
    );
    expect(result.xml).not.toContain(CAEPF);
    // Id do evento com o tpInsc do empregador (2) e o CPF completado com zeros (a conferir).
    expect(result.xml).toContain(`<evtMonit Id="ID2${EMPLOYER_CPF}000`);
    const [event] =
      await admin`select status from esocial_events where reference_id = ${signed.id}`;
    expect(event.status).toBe("draft");
  });

  it("ASO externo (fluxo B) com CNPJ alfanumérico (§13, resíduo 14): registra com as letras; letras trocadas divergem", async () => {
    // Exemplo oficial do CNPJ alfanumérico (IN RFB 2.229/2024), dígitos verificadores válidos.
    await admin`update companies set cnpj = '12ABC34501DE35' where id = ${I.companyA}`;
    const e = await exam();
    // Mesmos dígitos, letras diferentes: o app diverge (não compara só os dígitos).
    await expect(
      registerSignedAso(staff, e.id, externalDoc("12.XYZ.345/01DE-35"), pdf()),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const signed = await registerSignedAso(
      staff,
      e.id,
      externalDoc("12.abc.345/01de-35"),
      pdf(),
    );
    const [row] =
      await admin`select doc_company_cnpj, doc_company_registration_type from aso_signed_documents where id = ${signed.id}`;
    expect(row).toEqual({
      doc_company_cnpj: "12ABC34501DE35",
      doc_company_registration_type: "cnpj",
    });
    const problem = (doc: string) =>
      admin`select public.aso_external_conference_problem('org_a', ${e.id}::uuid, ${I.companyA}::uuid,
        'Func A', ${WORKER_CPF}, ${doc}, 'admissional', '2026-10-20', '88001', 'PI', 'fit') as p`;
    expect((await problem("12ABC34501DE35"))[0].p).toBeNull();
    expect((await problem("12XYZ34501DE35"))[0].p).toMatch(/inscrição da empresa/);
    // CHECK do banco: letras só nas 12 primeiras posições.
    await expect(
      admin`update aso_signed_documents set doc_company_cnpj = '12ABC34501DEXY' where id = ${signed.id}`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("troca CNPJ → CAEPF depois do registro: o ASO externo fica desatualizado e a reconferência diz por quê", async () => {
    const e = await exam();
    const signed = await registerSignedAso(
      staff,
      e.id,
      externalDoc("11.222.333/0001-81"),
      pdf(),
    );
    const [row] =
      await admin`select doc_company_registration_type from aso_signed_documents where id = ${signed.id}`;
    // Registro histórico: o tipo de inscrição em que o documento foi conferido.
    expect(row.doc_company_registration_type).toBe("cnpj");
    const current = async () =>
      (await listSignedAsos(staff, e.id)).find((i) => i.id === signed.id);
    expect((await current())?.outdated).toBe(false);
    await toCaepf();
    // A conferência usa a inscrição ATUAL da empresa (como na troca de número de CNPJ).
    expect((await current())?.outdated).toBe(true);
    await expect(
      generateS2220FromSignedAso(staff, e.id, signed.id, {}),
    ).rejects.toMatchObject({
      code: "VALIDATION",
    });
    const preview = await previewExternalConference(
      staff,
      e.id,
      externalDoc("11.222.333/0001-81"),
    );
    expect(preview.canRegister).toBe(false);
    expect(preview.divergences.map(describeDivergence)).toContain(
      'CAEPF da empresa: no exame "12345678901234"; no documento "11222333000181".',
    );
  });

  it("S-2220 de empresa com CAEPF sem o CPF do empregador: pendência bloqueante, nada gravado", async () => {
    await toCaepf(null);
    const e = await exam();
    const signed = await registerSignedAso(staff, e.id, externalDoc(CAEPF), pdf());
    const result = await generateS2220FromSignedAso(staff, e.id, signed.id, {}).catch(
      (error: unknown) => error,
    );
    expect(JSON.stringify(result)).toContain("employer.cpf");
    expect(
      await admin`select id from esocial_events where reference_id = ${signed.id}`,
    ).toHaveLength(0);
  });

  it("prévia v5 arquivada: mesmo conteúdo e mesmo hash depois da 0120", async () => {
    const e = await exam();
    const v5 = {
      schemaVersion: 5,
      status: "preview",
      notice: "PRÉVIA fictícia.",
      reference: "NR-7 7.5.19.1",
      examType: { code: "admissional", label: "Admissional" },
      company: { razaoSocial: "A Ltda", cnpj: "11222333000181", logo: null },
      employee: { fullName: "Func A", cpf: WORKER_CPF, jobRole: "Pedreiro" },
      risks: [],
      riskGroups: [],
      risksAbsence: null,
      procedures: { clinical: { performedAt: "2026-10-20" }, complementary: [] },
      conclusion: { result: "fit", label: "Apto para a função" },
      specificAptitudes: [],
      coordinator: null,
      examiner: {
        name: "Dra. Clínica",
        registration: "CRM 88001/PI",
        examDate: "2026-10-20",
      },
      warnings: [],
    };
    const sha = asoContentHash(v5 as unknown as AsoContent);
    const [stored] =
      await admin`insert into aso_documents (org_id, company_id, health_exam_id, version, content, content_sha256, generated_by)
        values ('org_a', ${I.companyA}, ${e.id}, 1, ${admin.json(v5)}, ${sha}, 'staff') returning id`;
    await toCaepf();
    const doc = await getDocument(staff, stored.id);
    expect(doc.contentSha256).toBe(sha);
    expect(asoContentHash(doc.content as AsoContent)).toBe(sha);
    expect((doc.content as { company: unknown }).company).toEqual(v5.company);
  });
});
