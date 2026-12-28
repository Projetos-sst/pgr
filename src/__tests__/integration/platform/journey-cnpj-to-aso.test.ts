/**
 * NOB-128(a): integração da jornada completa, num escritório limpo, pelas mesmas portas que a
 * tela e a API usam: consulta de CNPJ (provedor simulado, sem chamada externa) → empresa →
 * serviços → obra, GES e função → funcionário → risco e avaliação → PGR (consolidada e DOCX) →
 * PCMSO → exame → ASO. Em cada documento, o dado gravado no começo é o que sai no fim.
 *
 * Não é teste de navegador: roda as Route Handlers e os cores contra o Postgres efêmero. O
 * Gotenberg é simulado e devolve um PDF fixo; o HTML enviado a ele é o que se confere. O cadastro
 * dos profissionais (médicos, vínculo da conta e a validação das entradas de risco pelo
 * profissional) segue o precedente das suítes de Medicina: gravado pelo owner do banco ou pelo
 * helper de vínculo, porque não é o objeto da jornada. Dados fictícios.
 */
import type postgres from "postgres";
import PizZip from "pizzip";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));
jest.mock("@/shared/auth/require-auth", () => ({
  requireAuth: jest.fn().mockResolvedValue({ userId: "owner", sessionId: "sess" }),
}));
jest.mock("@/shared/integrations/providers/brasilapi", () => ({
  fetchBrasilApiCnpj: jest.fn(),
}));
jest.mock("@/shared/integrations/pdf/gotenberg", () => ({
  htmlToPdf: jest.fn(),
  docxToPdf: jest.fn(),
}));
jest.mock("@/shared/integrations/storage/company-logo-storage", () => ({
  downloadCompanyLogo: jest.fn().mockResolvedValue(null),
}));

import { GET as CNPJ_LOOKUP } from "@/app/api/integrations/cnpj/[cnpj]/route";
import { PUT as COMPANY_MODULES } from "@/app/api/v1/companies/[id]/modules/route";
import { GET as PCMSO_PDF } from "@/app/api/v1/companies/[id]/pcmso-documents/[docId]/pdf/route";
import { POST as COMPANY_POST } from "@/app/api/v1/companies/route";
import { POST as EMPLOYEE_POST } from "@/app/api/v1/employees/route";
import { POST as GES_POST } from "@/app/api/v1/ges/route";
import { GET as ASO_PDF } from "@/app/api/v1/health-exams/[id]/aso-documents/[docId]/pdf/route";
import { POST as JOB_ROLE_POST } from "@/app/api/v1/job-roles/route";
import { GET as CONSOLIDATED } from "@/app/api/v1/pgr/[id]/consolidated/route";
import { GET as PGR_DOCX } from "@/app/api/v1/pgr/[id]/docx/route";
import { POST as PGR_GES_POST } from "@/app/api/v1/pgr/[id]/ges/route";
import { POST as PGR_POST } from "@/app/api/v1/pgr/route";
import { POST as ASSESSMENT_POST } from "@/app/api/v1/risks/[id]/assessments/route";
import { POST as RISK_POST } from "@/app/api/v1/risks/route";
import { POST as WORK_UNIT_POST } from "@/app/api/v1/work-units/route";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { clearCnpjCache } from "@/shared/integrations/cnpj";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { fetchBrasilApiCnpj } from "@/shared/integrations/providers/brasilapi";
import {
  addProcedure,
  generateDocument as generateAso,
} from "@/shared/server/medicine/aso-core";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import { generateDocument as generatePcmso } from "@/shared/server/medicine/pcmso-document-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";

import { adminClient, applyMigrations } from "../_helpers/db";
import { recordExaminerNote } from "../_helpers/examiner-note";
import { seedPgrBase } from "../_helpers/pgr-seed";
import { linkByInvitation as link } from "../_helpers/professional-link";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const doctor: TenantContext = { ...owner, userId: "doctor", role: "collaborator" };
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000001281";
const EXAMINER = "aaaaaaaa-0000-4000-8000-000000001282";

/** Resposta fictícia do provedor de CNPJ (sem rede). */
const CNPJ = "11444777000161";
const CNPJ_FIXTURE = {
  cnpj: CNPJ,
  razaoSocial: "Construtora Jornada Fictícia Ltda",
  nomeFantasia: "Jornada Obras",
  cnae: "4120-4/00",
  mainActivity: "Construção de edifícios",
  situacao: "ATIVA",
  address: {
    zipCode: "65000000",
    street: "Rua Fictícia",
    number: "128",
    complement: "",
    district: "Centro",
    city: "São Luís",
    state: "MA",
  },
};
const WORKER = "Trabalhadora Jornada Fictícia";
const JOB_ROLE = "Operadora de betoneira";
const GES_NAME = "GES Concretagem";
const RISK = "Ruído contínuo da betoneira";

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "GET",
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": owner.tenantId,
      "x-dev-user": owner.userId,
      "x-dev-role": owner.role,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

async function created<T = { id: string }>(response: Response): Promise<T> {
  const body = await response.json();
  if (response.status !== 201)
    throw new Error(`esperado 201, veio ${response.status}: ${JSON.stringify(body)}`);
  return body as T;
}

/**
 * Texto corrido do `word/document.xml` do DOCX (sem as tags do WordprocessingML). O template usa
 * espaço não separável depois de palavras curtas ("da betoneira"): vira espaço comum aqui.
 */
function docxText(file: ArrayBuffer): string {
  const xml = new PizZip(file).file("word/document.xml")!.asText();
  return xml
    .replace(/<w:tab\/>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\u00a0/g, " ");
}

(enabled ? describe : describe.skip)(
  "NOB-128(a): jornada CNPJ → PGR → PCMSO → ASO",
  () => {
    let admin: ReturnType<typeof postgres>;
    const oldEnv = { ...process.env };

    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
    });
    afterAll(async () => {
      process.env = oldEnv;
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      jest.clearAllMocks();
      clearCnpjCache();
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      delete process.env.COMMERCIAL_CATALOG_ENABLED;
      jest.mocked(htmlToPdf).mockResolvedValue(Buffer.from("%PDF-1.7 fictício"));
      jest.mocked(fetchBrasilApiCnpj).mockResolvedValue({ ok: true, data: CNPJ_FIXTURE });
      await seedPgrBase(admin);
      await admin`insert into users (id, email) values ('owner','o@jornada.test'), ('doctor','d@jornada.test'), ('examiner','e@jornada.test')`;
      await admin`insert into org_memberships (org_id, user_id, role) values
      ('org_a','owner','owner'), ('org_a','doctor','collaborator'), ('org_a','examiner','collaborator')`;
    });

    it("o dado cadastrado é o que sai na consolidada, no DOCX do PGR, no PCMSO e no ASO", async () => {
      // 1. CNPJ → empresa (com os dados devolvidos pela consulta) → serviços.
      const lookup = await CNPJ_LOOKUP(
        call(`/api/integrations/cnpj/${CNPJ}`),
        params({ cnpj: CNPJ }),
      );
      expect(lookup.status).toBe(200);
      const { data: found } = (await lookup.json()) as { data: typeof CNPJ_FIXTURE };
      expect(fetchBrasilApiCnpj).toHaveBeenCalledWith(CNPJ);
      const company = await created(
        await COMPANY_POST(
          call("/api/v1/companies", {
            method: "POST",
            body: {
              cnpj: found.cnpj,
              razaoSocial: found.razaoSocial,
              nomeFantasia: found.nomeFantasia,
              cnae: found.cnae,
              mainActivity: found.mainActivity,
              riskGrade: "3",
              ...found.address,
            },
          }),
        ),
      );
      for (const service of ["pgr", "medicine"]) {
        const response = await COMPANY_MODULES(
          call(`/api/v1/companies/${company.id}/modules`, {
            method: "PUT",
            body: {
              module: service,
              enabled: true,
              reason: "Contrato fictício da jornada.",
            },
          }),
          params({ id: company.id }),
        );
        expect(response.status).toBe(200);
      }

      // 2. Obra, GES, função (com o vínculo e o nº de trabalhadores) e funcionário.
      const workUnit = await created(
        await WORK_UNIT_POST(
          call("/api/v1/work-units", {
            method: "POST",
            body: {
              companyId: company.id,
              name: "Obra Centro",
              description: "Edifício residencial",
            },
          }),
        ),
      );
      const ges = await created(
        await GES_POST(
          call("/api/v1/ges", {
            method: "POST",
            body: { companyId: company.id, workUnitId: workUnit.id, name: GES_NAME },
          }),
        ),
      );
      const jobRole = await created(
        await JOB_ROLE_POST(
          call("/api/v1/job-roles", {
            method: "POST",
            body: {
              companyId: company.id,
              title: JOB_ROLE,
              gesId: ges.id,
              workerCount: 3,
            },
          }),
        ),
      );
      const employee = await created(
        await EMPLOYEE_POST(
          call("/api/v1/employees", {
            method: "POST",
            body: {
              companyId: company.id,
              fullName: WORKER,
              cpf: "52998224725",
              gesId: ges.id,
              jobRoleId: jobRole.id,
              admissionDate: "2026-01-05",
            },
          }),
        ),
      );

      // 3. Risco com o agente nocivo e a avaliação.
      const risk = await created(
        await RISK_POST(
          call("/api/v1/risks", {
            method: "POST",
            body: {
              gesId: ges.id,
              agentType: "physical",
              description: RISK,
              possibleInjuries: "Perda auditiva induzida por ruído",
              noxiousAgentCode: "02.01.001",
            },
          }),
        ),
      );
      const assessment = await created<{ riskLevel: number }>(
        await ASSESSMENT_POST(
          call(`/api/v1/risks/${risk.id}/assessments`, {
            method: "POST",
            body: {
              criterion: "qualitative",
              probability: 3,
              severity: 4,
              assessedAt: "2026-02-01",
            },
          }),
          params({ id: risk.id }),
        ),
      );
      expect(assessment.riskLevel).toBe(12);

      // 4. PGR da obra com o GES: consolidada e DOCX (prévia) com o mesmo dado.
      const pgr = await created(
        await PGR_POST(
          call("/api/v1/pgr", {
            method: "POST",
            body: {
              companyId: company.id,
              workUnitId: workUnit.id,
              responsible: "Eng. Responsável Fictício",
              registrationType: "not_applicable",
              issuedAt: "2026-02-01",
              validUntil: "2028-01-31",
              declarationAccepted: true,
            },
          }),
        ),
      );
      await created(
        await PGR_GES_POST(
          call(`/api/v1/pgr/${pgr.id}/ges`, { method: "POST", body: { gesId: ges.id } }),
          params({ id: pgr.id }),
        ),
      );
      const consolidatedResponse = await CONSOLIDATED(
        call(`/api/v1/pgr/${pgr.id}/consolidated`),
        params({ id: pgr.id }),
      );
      expect(consolidatedResponse.status).toBe(200);
      const consolidated = (await consolidatedResponse.json()) as {
        pgr: { company: { razaoSocial: string; cnpj: string; cnae: string } };
        ges: {
          name: string;
          risks: { description: string; noxiousAgentCode: string; riskLevel: number }[];
        }[];
      };
      expect(consolidated.pgr.company).toMatchObject({
        razaoSocial: CNPJ_FIXTURE.razaoSocial,
        cnpj: CNPJ,
        cnae: CNPJ_FIXTURE.cnae,
      });
      expect(consolidated.ges).toEqual([
        expect.objectContaining({
          name: GES_NAME,
          risks: [
            expect.objectContaining({
              description: RISK,
              noxiousAgentCode: "02.01.001",
              riskLevel: 12,
            }),
          ],
        }),
      ]);

      const docx = await PGR_DOCX(
        call(`/api/v1/pgr/${pgr.id}/docx`),
        params({ id: pgr.id }),
      );
      expect(docx.status).toBe(200);
      expect(docx.headers.get("x-pgr-purpose")).toBe("preview");
      // O template põe parte dos títulos em caixa alta: a conferência ignora a caixa.
      const pgrText = docxText(await docx.arrayBuffer()).toLocaleUpperCase("pt-BR");
      for (const value of [
        CNPJ_FIXTURE.razaoSocial,
        "11.444.777/0001-61",
        GES_NAME,
        JOB_ROLE,
        RISK,
      ])
        expect(pgrText).toContain(value.toLocaleUpperCase("pt-BR"));

      // 5. Profissionais (precedente das suítes de Medicina) e base de riscos validada.
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Jornada', '62801', 'physician', 'MA', '9128', 'internal', 'active'),
      (${EXAMINER}, 'org_a', 'Dr. Examinador Jornada', '62802', 'physician', 'MA', '8128', 'external', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${company.id}, ${COORDINATOR}, '2026-01-01', 'owner')`;
      await link(owner, COORDINATOR, {
        userId: "doctor",
        reason: "Coordenadora fictícia.",
      });
      await link(owner, EXAMINER, { userId: "examiner", reason: "Examinador fictício." });
      const source = await registerMedicalRiskSource(owner, company.id, {
        kind: "internal",
        pgrId: pgr.id,
      });
      await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;

      // 6. Plano de exames aprovado e PCMSO (prévia) com o mesmo dado.
      const plan = await createDraft(owner, company.id);
      const items = (await getPlan(owner, plan.id)).items;
      expect(items.map((item) => item.procedureCode)).toContain("0281");
      for (const item of items)
        await decideItem(doctor, plan.id, item.id, {
          decision: "kept",
          periodicity: "Admissional, anual e demissional",
        });
      await approve(doctor, plan.id, { note: "Aprovação fictícia da jornada." });
      const pcmso = await generatePcmso(owner, company.id, { cycleStart: "2026-11-01" });
      const pcmsoResponse = await PCMSO_PDF(
        call(`/api/v1/companies/${company.id}/pcmso-documents/${pcmso.id}/pdf`),
        params({ id: company.id, docId: pcmso.id }),
      );
      expect(pcmsoResponse.status).toBe(200);
      const pcmsoHtml = jest.mocked(htmlToPdf).mock.calls.at(-1)![0];
      for (const value of [
        CNPJ_FIXTURE.razaoSocial,
        GES_NAME,
        JOB_ROLE,
        "Dra. Coordenadora Jornada",
      ])
        expect(pcmsoHtml).toContain(value);
      expect(pcmsoHtml).toMatch(/Audiometria/);

      // 7. Exame com o complementar previsto e ASO (prévia) com o mesmo dado.
      const exam = await createHealthExam("org_a", {
        employeeId: employee.id,
        doctorId: EXAMINER,
        examType: "admissional",
        performedAt: "2026-01-05",
        aptitude: "fit",
        clinicalExamModality: "in_person",
      } as Parameters<typeof createHealthExam>[1]);
      await recordExaminerNote(admin, exam.id);
      await addProcedure(owner, exam.id, { code: "0281", performedAt: "2026-01-05" });
      const aso = await generateAso(owner, exam.id);
      const asoResponse = await ASO_PDF(
        call(`/api/v1/health-exams/${exam.id}/aso-documents/${aso.id}/pdf`),
        params({ id: exam.id, docId: aso.id }),
      );
      expect(asoResponse.status).toBe(200);
      const asoHtml = jest.mocked(htmlToPdf).mock.calls.at(-1)![0];
      for (const value of [
        WORKER,
        CNPJ_FIXTURE.razaoSocial,
        JOB_ROLE,
        "Dr. Examinador Jornada",
        "RQE 8128",
        aso.contentSha256,
      ])
        expect(asoHtml).toContain(value);
      expect(asoHtml).toMatch(/Ruído/);
    }, 120_000);
  },
);
