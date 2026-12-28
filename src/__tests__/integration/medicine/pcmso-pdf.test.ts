/**
 * PDF da prévia arquivada do PCMSO e citação do relatório analítico (NOB-109) contra Postgres
 * efêmero. Citação só de relatório FINALIZADO com efeito (nenhum, prévia, finalizado, corrigido,
 * finalizado de novo). PDF do conteúdo arquivado: hash conferido, perfil cliente 403, outro tenant
 * ou outra empresa 404, logo lido só na impressão (falha = sem logo) e prévia v3 ainda renderiza.
 * O Gotenberg é simulado. Dados fictícios.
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
jest.mock("@/shared/integrations/pdf/gotenberg", () => ({
  htmlToPdf: jest.fn(),
}));
jest.mock("@/shared/integrations/storage/company-logo-storage", () => ({
  downloadCompanyLogo: jest.fn(),
}));
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { getLatestFinalizedAnalyticalReport } from "@/shared/db/repositories/pcmso-analytical-reports";
import {
  pcmsoContentHash,
  type PcmsoContent,
} from "@/shared/domains/medicine/pcmso-composition";
import { PCMSO_PDF_PREVIEW_BANNER } from "@/shared/domains/medicine/pcmso-pdf-template";
import { downloadCompanyLogo } from "@/shared/integrations/storage/company-logo-storage";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import { generateReport } from "@/shared/server/medicine/analytical-report-core";
import {
  registerReportEvent,
  voidReportEvent,
} from "@/shared/server/medicine/analytical-report-presentation-core";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import { getPcmsoReadiness } from "@/shared/server/medicine/pcmso-readiness-core";
import {
  generateDocument,
  getDocument,
} from "@/shared/server/medicine/pcmso-document-core";
import { GET as PDF } from "@/app/api/v1/companies/[id]/pcmso-documents/[docId]/pdf/route";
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
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const MEDICO = "aaaaaaaa-0000-4000-8000-000000000b01";
const COMPANY_C = "cccccccc-0000-4000-8000-000000000b02";
const LOGO = "org_a/logos/0f8b6c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b.png";
const PERIOD = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const req = (ctx: TenantContext) =>
  new NextRequest("http://localhost/api/v1/companies", {
    method: "GET",
    headers: {
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });

(enabled ? describe : describe.skip)(
  "pcmso pdf and analytical citation (NOB-109)",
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
      (htmlToPdf as jest.Mock).mockResolvedValue(Buffer.from("%PDF-1.7 fictício"));
      (downloadCompanyLogo as jest.Mock).mockResolvedValue(PNG);
      await seedPgrBase(admin);
      await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('owner-b','ob@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator'),('org_b','owner-b','owner')`;
      await admin`update companies set cnae='4120-4', main_activity='Construção de edifícios', risk_grade=3, logo_path=${LOGO} where id=${I.companyA}`;
      await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_C}, 'org_a', '33444555000166', 'C Fictícia Ltda')`;
      await admin`insert into company_modules (org_id, company_id, module, enabled) values ('org_a', ${COMPANY_C}, 'medicine', true)`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status)
      values (${MEDICO}, 'org_a', 'Dra. Coordenadora Fictícia', '65001', 'physician', 'MA', '966', 'internal', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${MEDICO}, '2025-01-01', 'owner')`;
      await admin`update risks set noxious_agent_code='02.01.001', possible_injuries='Perda auditiva induzida por ruído' where id=${I.riskA}`;
      const source = await registerMedicalRiskSource(owner, I.companyA, {
        kind: "internal",
        pgrId: I.pgrA,
      });
      await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
      await link(owner, MEDICO, { userId: "doctor", reason: "Coordenadora fictícia." });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
    });

    async function approvedPlan() {
      const plan = await createDraft(staff, I.companyA);
      const [item] = (await getPlan(staff, plan.id)).items;
      await decideItem(doctor, plan.id, item.id, {
        decision: "kept",
        periodicity: "Admissional, anual e demissional",
      });
      return approve(doctor, plan.id, { note: "Aprovação fictícia." });
    }
    const citation = async () => {
      const created = await generateDocument(staff, I.companyA, {
        cycleStart: "2026-11-01",
      });
      return ((await getDocument(staff, created.id)).content as PcmsoContent)
        .analyticalReport;
    };
    const readinessCodes = async () =>
      (await getPcmsoReadiness(staff, I.companyA)).items.map((i) => i.code);

    it("cita só relatório finalizado com efeito: nenhum, prévia, finalizado, corrigido e finalizado de novo", async () => {
      await approvedPlan();
      // Nenhum relatório.
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toBeNull();
      expect(await citation()).toMatchObject({
        status: "pending",
        note: expect.stringMatching(/nenhum relatório analítico finalizado/),
      });
      // Só a prévia do relatório: continua pendente; a conferência avisa.
      const report = await generateReport(doctor, I.companyA, PERIOD);
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toBeNull();
      expect(await citation()).toMatchObject({ status: "pending" });
      expect(await readinessCodes()).toContain("analytical_report_not_finalized");
      // Finalizado: citado com id, versão, período, hash e data da finalização.
      const fin = await registerReportEvent(doctor, report.id, { kind: "finalized" });
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toMatchObject({
        id: report.id,
        finalizedAt: fin.recordedAt,
      });
      expect(await citation()).toMatchObject({
        status: "available",
        reportId: report.id,
        version: report.version,
        periodStart: PERIOD.periodStart,
        periodEnd: PERIOD.periodEnd,
        contentSha256: report.contentSha256,
        finalizedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
      expect(await readinessCodes()).not.toContain("analytical_report_not_finalized");
      // Finalização corrigida: volta a pendente.
      await voidReportEvent(doctor, fin.id, {
        reason: "Correção fictícia da finalização.",
      });
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toBeNull();
      expect(await citation()).toMatchObject({ status: "pending" });
      // Finalizada de novo: citada outra vez (a finalização nova é a que vale).
      const again = await registerReportEvent(doctor, report.id, { kind: "finalized" });
      expect(await getLatestFinalizedAnalyticalReport(staff, I.companyA)).toMatchObject({
        id: report.id,
        finalizedAt: again.recordedAt,
      });
      expect(await citation()).toMatchObject({
        status: "available",
        reportId: report.id,
      });
      expect(await readinessCodes()).not.toContain(
        "analytical_report_newer_not_finalized",
      );
      // Relatório mais novo ainda não finalizado: o PCMSO segue citando o finalizado e a
      // conferência avisa.
      const newer = await generateReport(doctor, I.companyA, {
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        variationDiscussion: "Discussão fictícia das variações em relação ao anterior.",
      });
      expect(newer.version).toBeGreaterThan(report.version);
      expect(await citation()).toMatchObject({
        status: "available",
        reportId: report.id,
      });
      const codes = await readinessCodes();
      expect(codes).toContain("analytical_report_newer_not_finalized");
      expect(codes).not.toContain("analytical_report_not_finalized");
      // Isolamento.
      await expect(
        getLatestFinalizedAnalyticalReport(ownerB, I.companyA),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("PDF: do conteúdo arquivado, com faixa e logo; papéis, isolamento, empresa da URL e hash", async () => {
      await approvedPlan();
      const doc = await generateDocument(staff, I.companyA, { cycleStart: "2026-11-01" });
      const params = (id: string = I.companyA, docId: string = doc.id) => ({
        params: Promise.resolve({ id, docId }),
      });
      const ok = await PDF(req(staff), params());
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toBe("application/pdf");
      expect(ok.headers.get("content-disposition")).toContain(
        `pcmso-previa-v${doc.version}.pdf`,
      );
      expect(downloadCompanyLogo).toHaveBeenCalledWith(LOGO);
      const [html, , options] = (htmlToPdf as jest.Mock).mock.calls[0];
      expect(html).toContain(PCMSO_PDF_PREVIEW_BANNER);
      expect(html).toContain("data:image/png;base64,");
      expect(html).toContain(doc.contentSha256);
      // PCMSO definitivo (v7): identificação curta e paginação no cabeçalho, marcadores do PDF e
      // margem superior maior para o cabeçalho; o rodapé mantém a faixa de prévia.
      expect(options.headerHtml).toContain('class="totalPages"');
      expect(options.headerHtml).toContain(`prévia v${doc.version}`);
      expect(options.footerHtml).toContain("sem validade como PCMSO assinado");
      expect(options.outline).toBe(true);
      expect(options.page).toMatchObject({
        paperWidth: "8.27",
        paperHeight: "11.7",
        marginTop: "0.8",
      });
      // Sumário numerado: o mock não é PDF de verdade, então fica a primeira passagem (sem número).
      expect(htmlToPdf).toHaveBeenCalledTimes(1);
      expect(html).toContain('<span class="pg"></span>');

      // Falha do storage: PDF sai sem logo.
      (downloadCompanyLogo as jest.Mock).mockRejectedValue(new Error("indisponível"));
      expect((await PDF(req(staff), params())).status).toBe(200);
      expect((htmlToPdf as jest.Mock).mock.calls[1][0]).not.toContain("data:image");

      expect((await PDF(req({ ...owner, role: "client" }), params())).status).toBe(403);
      expect((await PDF(req(ownerB), params())).status).toBe(404);
      expect((await PDF(req(staff), params(COMPANY_C))).status).toBe(404);
      expect((await PDF(req(staff), params(I.companyA, "x"))).status).toBe(422);

      // Conteúdo arquivado adulterado fora do app: o hash não confere, nada é gerado.
      (htmlToPdf as jest.Mock).mockClear();
      await admin`update pcmso_documents set content = jsonb_set(content, '{company,razaoSocial}', '"Adulterada"') where id=${doc.id}`;
      const tampered = await PDF(req(staff), params());
      expect(tampered.status).toBe(422);
      expect(htmlToPdf).not.toHaveBeenCalled();
    });

    it("prévia v3 arquivada (antes do texto-base) ainda renderiza, sem inventar seções", async () => {
      const plan = await approvedPlan();
      const doc = await generateDocument(staff, I.companyA, { cycleStart: "2026-11-01" });
      const stored = (await getDocument(staff, doc.id)).content as PcmsoContent;
      const v3 = { ...stored, schemaVersion: 3 } as Partial<PcmsoContent>;
      delete v3.textTemplate;
      v3.company = { ...stored.company } as PcmsoContent["company"];
      delete (v3.company as Partial<PcmsoContent["company"]>).logo;
      const hash = pcmsoContentHash(v3 as PcmsoContent);
      await admin`insert into pcmso_documents (org_id, company_id, version, cycle_start, cycle_end, exam_plan_id, content, content_sha256, risk_basis_digest, generated_by)
      values ('org_a', ${I.companyA}, 50, '2026-11-01', '2027-10-31', ${plan.id}, ${admin.json(v3 as never)}, ${hash},
        public.medical_risk_basis_digest('org_a', ${I.companyA}::uuid), 'staff')`;
      const [legacy] =
        await admin`select id from pcmso_documents where version = 50 and company_id = ${I.companyA}`;
      const res = await PDF(req(staff), {
        params: Promise.resolve({ id: I.companyA, docId: legacy.id as string }),
      });
      expect(res.status).toBe(200);
      const html = (htmlToPdf as jest.Mock).mock.calls[0][0] as string;
      expect(html).toContain("esquema v3");
      expect(html).toContain("Riscos, exames e periodicidade por GES e função");
      expect(html).not.toContain("Prontuário médico e sigilo");
      // v3 não guardava o logo: não há leitura do storage.
      expect(downloadCompanyLogo).not.toHaveBeenCalled();
    });
  },
);
