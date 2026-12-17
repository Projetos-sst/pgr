/**
 * NOB-129: matriz de acesso das rotas REST que entregam documento binário (PDF, DOCX, ZIP) ou a
 * URL assinada de um arquivo do GED. Uma tabela, as mesmas perguntas para cada rota:
 *
 * - dono do escritório, na empresa alvo → sai o arquivo (controle positivo);
 * - outro escritório → 404 (nunca revela que o id existe);
 * - papel `client` → 403 antes de gerar qualquer coisa;
 * - serviço da empresa desligado → 404 (a RLS de módulo esconde o registro);
 * - colaborador com escopo em outra empresa → 404; na empresa do escopo → sai o arquivo.
 *
 * O período de teste (`emission-gate`) trava só a emissão do PGR; prévia, PCMSO e ASO seguem
 * livres até a NOB-131 decidir outra regra (aqui só se prova o que existe).
 *
 * Os registros arquivados são gravados direto pelo owner do banco com um conteúdo sintético
 * (SHA-256 calculado pela mesma função de hash), e os montadores de HTML viram um HTML fixo: a
 * suíte prova o acesso, não o layout (cada documento tem a sua suíte de conteúdo). Gotenberg e
 * Storage são simulados. Dados fictícios.
 */
import { randomUUID } from "node:crypto";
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
jest.mock("@/shared/tenant/switcher", () => ({
  getTenantSwitcher: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/shared/integrations/pdf/gotenberg", () => ({
  htmlToPdf: jest.fn().mockResolvedValue(Buffer.from("%PDF-1.7 fictício")),
  docxToPdf: jest.fn().mockResolvedValue(Buffer.from("%PDF-1.7 fictício")),
}));
jest.mock("@/shared/integrations/storage/company-logo-storage", () => ({
  downloadCompanyLogo: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/shared/integrations/storage/documents-storage", () => ({
  ...jest.requireActual("@/shared/integrations/storage/documents-storage"),
  getSignedDownloadUrl: jest.fn().mockResolvedValue("https://storage.example/assinada"),
  downloadDocumentObject: jest
    .fn()
    .mockResolvedValue({ status: "found", bytes: Buffer.from("arquivo fictício") }),
  putDocumentObject: jest.fn(async (orgId: string, groupId: string) => ({
    storagePath: `${orgId}/${groupId}/v1-fixture.pdf`,
    sizeBytes: 4,
  })),
  removeDocumentObject: jest.fn(async () => undefined),
  putGeneratedDocument: jest.fn(async (orgId: string, documentId: string) => ({
    storagePath: `${orgId}/generated/${documentId}.docx`,
    sizeBytes: 4,
  })),
}));
jest.mock("@/shared/domains/medicine/aso-pdf-template", () => ({
  ...jest.requireActual("@/shared/domains/medicine/aso-pdf-template"),
  buildAsoPdfHtml: () => "<html>fixture</html>",
}));
jest.mock("@/shared/domains/medicine/pcmso-pdf-template", () => ({
  ...jest.requireActual("@/shared/domains/medicine/pcmso-pdf-template"),
  buildPcmsoPdfHtml: () => "<html>fixture</html>",
  buildPcmsoPdfHeaderHtml: () => null,
  buildPcmsoPdfFooterHtml: () => "",
  pcmsoPdfPage: () => undefined,
  isDefinitivePcmso: () => false,
  pcmsoTocAnchorIds: () => [],
}));
jest.mock("@/shared/domains/medicine/analytical-report-pdf-template", () => ({
  ...jest.requireActual("@/shared/domains/medicine/analytical-report-pdf-template"),
  buildAnalyticalReportPdfHtml: () => "<html>fixture</html>",
  buildAnalyticalReportPdfHeaderHtml: () => "",
  buildAnalyticalReportPdfFooterHtml: () => "",
}));
jest.mock("@/shared/domains/medicine/action-schedule-pdf-template", () => ({
  ...jest.requireActual("@/shared/domains/medicine/action-schedule-pdf-template"),
  buildActionSchedulePdfHtml: () => "<html>fixture</html>",
  buildActionSchedulePdfHeaderHtml: () => "",
  buildActionSchedulePdfFooterHtml: () => "",
  actionSchedulePdfFileName: () => "cronograma.pdf",
}));
jest.mock("@/shared/domains/medicine/result-receipt-template", () => ({
  ...jest.requireActual("@/shared/domains/medicine/result-receipt-template"),
  buildResultReceiptHtml: () => "<html>fixture</html>",
}));

import { GET as analyticalPdf } from "@/app/api/v1/analytical-reports/[id]/pdf/route";
import { GET as pcmsoPdf } from "@/app/api/v1/companies/[id]/pcmso-documents/[docId]/pdf/route";
import { GET as documentDownload } from "@/app/api/v1/documents/[id]/download/route";
import {
  GET as listDocuments,
  POST as createDocumentRoute,
} from "@/app/api/v1/documents/route";
import { GET as asoPdf } from "@/app/api/v1/health-exams/[id]/aso-documents/[docId]/pdf/route";
import { GET as actionSchedulePdf } from "@/app/api/v1/pcmso-action-cycles/[cycleId]/pdf/route";
import { GET as pgrDocxGet, POST as pgrDocxPost } from "@/app/api/v1/pgr/[id]/docx/route";
import { GET as pgrPdf } from "@/app/api/v1/pgr/[id]/pdf/route";
import { POST as retentionExport } from "@/app/api/v1/pgr/[id]/retention-exports/route";
import { GET as reportPdf } from "@/app/api/v1/reports/[type]/route";
import { GET as resultReceiptPdf } from "@/app/api/v1/result-receipts/[id]/pdf/route";
import { ForbiddenError } from "@/shared/auth/errors";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { enqueuePgrPdf } from "@/shared/db/repositories/pdf-batch";
import { insertFinalIssueDocument } from "@/shared/db/repositories/pgr-document-approvals";
import type { Job } from "@/shared/db/schema/jobs";
import { runAsActor } from "@/shared/db/session-actor";
import { withOrg } from "@/shared/db/with-org";
import { analyticalReportHash } from "@/shared/domains/medicine/analytical-report";
import { toActionError } from "@/shared/server/action-error";
import {
  discardPdfBatchDocument,
  processPdfBatchJob,
} from "@/shared/server/platform/pdf-batch-core";
import { removeDocumentObject } from "@/shared/integrations/storage/documents-storage";

import {
  ACCESS_IDS as X,
  seedAccessScopeFixtures,
} from "../../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

type Role = "owner" | "collaborator" | "client";
type User = { id: string; role: Role; tenant: string };

const OWNER: User = { id: X.owner, role: "owner", tenant: "org_a" };
const OTHER_OFFICE: User = { id: "binary-outsider", role: "owner", tenant: "org_b" };
const CLIENT: User = { id: X.representative, role: "client", tenant: "org_a" };
/** Colaborador com escopo (segurança e saúde) só na empresa A. */
const SCOPED: User = { id: X.scoped, role: "collaborator", tenant: "org_a" };

/** Conteúdo arquivado sintético: todos os documentos usam o mesmo SHA-256 estável. */
const CONTENT = { fixture: "matriz de acesso NOB-129" };
const SHA = analyticalReportHash(CONTENT);
const MEDICO = "11111111-1111-4111-8111-0000000001a1";

/** Ids dos artefatos de uma empresa. */
type Artifacts = {
  company: string;
  pgr: string;
  exam: string;
  aso: string;
  pcmso: string;
  analytical: string;
  cycle: string;
  receipt: string;
  document: string;
};

const FOR_A: Artifacts = {
  company: I.companyA,
  pgr: I.pgrA,
  exam: X.examA,
  aso: "11111111-1111-4111-8111-0000000001b1",
  pcmso: "11111111-1111-4111-8111-0000000001b2",
  analytical: "11111111-1111-4111-8111-0000000001b3",
  cycle: "11111111-1111-4111-8111-0000000001b4",
  receipt: "11111111-1111-4111-8111-0000000001b5",
  document: "11111111-1111-4111-8111-0000000001b6",
};
const FOR_A2: Artifacts = {
  company: X.companyA2,
  pgr: X.pgrA2,
  exam: X.examA2,
  aso: "33333333-3333-4333-8333-0000000002b1",
  pcmso: "33333333-3333-4333-8333-0000000002b2",
  analytical: "33333333-3333-4333-8333-0000000002b3",
  cycle: "33333333-3333-4333-8333-0000000002b4",
  receipt: "33333333-3333-4333-8333-0000000002b5",
  document: "33333333-3333-4333-8333-0000000002b6",
};

async function seedArtifacts(
  admin: ReturnType<typeof postgres>,
  a: Artifacts,
  employeeId: string,
  suffix: string,
): Promise<void> {
  const content = admin.json(CONTENT);
  const [plan] = await admin`insert into medical_exam_plans
      (org_id, company_id, version, based_on, rules_version, catalog_version, prepared_by)
    values ('org_a', ${a.company}, 1, ${admin.json({})}, 'fixture', 'fixture', 'fixture')
    returning id`;
  await admin`insert into aso_documents
      (id, org_id, company_id, health_exam_id, version, content, content_sha256, generated_by)
    values (${a.aso}, 'org_a', ${a.company}, ${a.exam}, 1, ${content}, ${SHA}, 'fixture')`;
  await admin`insert into pcmso_documents
      (id, org_id, company_id, version, cycle_start, cycle_end, exam_plan_id, content, content_sha256, generated_by)
    values (${a.pcmso}, 'org_a', ${a.company}, 1, '2026-01-01', '2026-12-31', ${plan.id}, ${content}, ${SHA}, 'fixture')`;
  await admin`insert into pcmso_analytical_reports
      (id, org_id, company_id, version, period_start, period_end, content, content_sha256,
       authored_by_medico_id, generated_by)
    values (${a.analytical}, 'org_a', ${a.company}, 1, '2025-01-01', '2025-12-31', ${content}, ${SHA},
       ${MEDICO}, 'fixture')`;
  await admin`insert into pcmso_action_cycles
      (id, org_id, company_id, start_month, end_month, created_by, updated_by)
    values (${a.cycle}, 'org_a', ${a.company}, '2026-01-01', '2026-12-01', 'fixture', 'fixture')`;
  const [procedure] = await admin`insert into standalone_complementary_procedures
      (org_id, company_id, employee_id, procedure_code, performed_at, created_by, updated_by)
    values ('org_a', ${a.company}, ${employeeId}, '0001', '2026-02-01', 'fixture', 'fixture')
    returning id`;
  await admin`insert into complementary_result_receipts
      (id, org_id, company_id, employee_id, procedure_id, kind, occurred_at, recorded_by,
       method, delivered_by_kind, delivered_by_name, content, content_sha256)
    values (${a.receipt}, 'org_a', ${a.company}, ${employeeId}, ${procedure.id}, 'delivered', now(),
       'fixture', 'physical_copy', 'office', 'Equipe fictícia', ${content}, ${SHA})`;
  await admin`insert into documents
      (id, org_id, document_group_id, name, doc_type, storage_path, size_bytes,
       related_entity_type, related_entity_id)
    values (${a.document}, 'org_a', gen_random_uuid(), ${`PGR emitido ${suffix}.docx`}, 'PGR',
       ${`org_a/fixture/pgr-${suffix}.docx`}, 10, 'pgr', ${a.pgr})`;
}

function request(
  path: string,
  user: User,
  init: { method?: string; body?: unknown } = {},
) {
  return new NextRequest(`http://localhost/api/v1/${path}`, {
    method: init.method ?? "GET",
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": user.tenant,
      "x-dev-user": user.id,
      "x-dev-role": user.role,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
const params = <T>(value: T) => ({ params: Promise.resolve(value) });

type RouteCase = {
  route: string;
  /** Serviço da empresa que a rota exige. */
  module: "pgr" | "medicine";
  call: (user: User, a: Artifacts) => Promise<Response>;
};

const ROUTES: RouteCase[] = [
  {
    route: "GET /pgr/{id}/pdf",
    module: "pgr",
    call: (u, a) => pgrPdf(request(`pgr/${a.pgr}/pdf`, u), params({ id: a.pgr })),
  },
  {
    route: "GET /pgr/{id}/docx",
    module: "pgr",
    call: (u, a) => pgrDocxGet(request(`pgr/${a.pgr}/docx`, u), params({ id: a.pgr })),
  },
  {
    route: "POST /pgr/{id}/retention-exports",
    module: "pgr",
    call: (u, a) =>
      retentionExport(
        request(`pgr/${a.pgr}/retention-exports`, u, { method: "POST" }),
        params({ id: a.pgr }),
      ),
  },
  {
    route: "GET /documents/{id}/download",
    module: "pgr",
    // NOB-129 (0126): antes só isolava por escritório; o arquivo vinculado ao PGR de outra
    // empresa saía para o colaborador com escopo e com o serviço de PGR desligado.
    call: (u, a) =>
      documentDownload(
        request(`documents/${a.document}/download`, u),
        params({ id: a.document }),
      ),
  },
  {
    route: "GET /health-exams/{id}/aso-documents/{docId}/pdf",
    module: "medicine",
    call: (u, a) =>
      asoPdf(
        request(`health-exams/${a.exam}/aso-documents/${a.aso}/pdf`, u),
        params({ id: a.exam, docId: a.aso }),
      ),
  },
  {
    route: "GET /companies/{id}/pcmso-documents/{docId}/pdf",
    module: "medicine",
    call: (u, a) =>
      pcmsoPdf(
        request(`companies/${a.company}/pcmso-documents/${a.pcmso}/pdf`, u),
        params({ id: a.company, docId: a.pcmso }),
      ),
  },
  {
    route: "GET /analytical-reports/{id}/pdf",
    module: "medicine",
    call: (u, a) =>
      analyticalPdf(
        request(`analytical-reports/${a.analytical}/pdf`, u),
        params({ id: a.analytical }),
      ),
  },
  {
    route: "GET /pcmso-action-cycles/{cycleId}/pdf",
    module: "medicine",
    call: (u, a) =>
      actionSchedulePdf(
        request(`pcmso-action-cycles/${a.cycle}/pdf`, u),
        params({ cycleId: a.cycle }),
      ),
  },
  {
    route: "GET /result-receipts/{id}/pdf",
    module: "medicine",
    call: (u, a) =>
      resultReceiptPdf(
        request(`result-receipts/${a.receipt}/pdf`, u),
        params({ id: a.receipt }),
      ),
  },
];

(enabled ? describe : describe.skip)(
  "NOB-129: matriz de acesso dos documentos binários",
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
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      delete process.env.COMMERCIAL_CATALOG_ENABLED;
      await seedPgrBase(admin);
      await seedAccessScopeFixtures(admin);
      await admin`insert into medicos (id, org_id, name, crm, status)
      values (${MEDICO}, 'org_a', 'Dra. Fictícia', 'CRM-FX 0129', 'active')`;
      await admin`insert into member_access_scopes (org_id, user_id, company_id, area, granted_by)
      values ('org_a', ${X.scoped}, ${I.companyA}, 'safety', ${X.owner}),
             ('org_a', ${X.scoped}, ${I.companyA}, 'health', ${X.owner})`;
      await seedArtifacts(admin, FOR_A, I.employeeA, "a");
      await seedArtifacts(admin, FOR_A2, X.employeeA2, "a2");
    });

    describe.each(ROUTES)("$route", ({ module, call }) => {
      it("dono do escritório recebe o arquivo", async () => {
        const response = await call(OWNER, FOR_A2);
        expect(response.status).toBe(200);
      });

      it("outro escritório → 404", async () => {
        expect((await call(OTHER_OFFICE, FOR_A2)).status).toBe(404);
      });

      it("papel client → 403", async () => {
        expect((await call(CLIENT, FOR_A2)).status).toBe(403);
      });

      it("serviço da empresa desligado → 404", async () => {
        await admin`update company_modules set enabled = false
        where org_id = 'org_a' and company_id = ${X.companyA2} and module = ${module}`;
        expect((await call(OWNER, FOR_A2)).status).toBe(404);
      });

      it("colaborador fora do escopo → 404; na empresa do escopo → 200", async () => {
        expect((await call(SCOPED, FOR_A)).status).toBe(200);
        expect((await call(SCOPED, FOR_A2)).status).toBe(404);
      });
    });

    describe("GED: vínculo com registro de empresa (0126)", () => {
      const UNLINKED = "11111111-1111-4111-8111-0000000001c1";
      const linkedIn = {
        ges: "11111111-1111-4111-8111-0000000001c2",
        risk: "11111111-1111-4111-8111-0000000001c3",
        art: "11111111-1111-4111-8111-0000000001c4",
      };
      const linkedOut = {
        ges: "33333333-3333-4333-8333-0000000002c2",
        risk: "33333333-3333-4333-8333-0000000002c3",
        art: "33333333-3333-4333-8333-0000000002c4",
      };
      const scopedCtx = {
        tenantId: "org_a",
        userId: X.scoped,
        role: "collaborator" as const,
        plan: "pro" as const,
      };

      async function seedLinked(id: string, type: string, entity: string) {
        await admin`insert into documents
            (id, org_id, document_group_id, name, doc_type, storage_path, size_bytes,
             related_entity_type, related_entity_id)
          values (${id}, 'org_a', gen_random_uuid(), ${`Anexo ${type}`}, 'Anexo',
             ${`org_a/fixture/${id}.pdf`}, 10, ${type}, ${entity})`;
      }

      beforeEach(async () => {
        await admin`insert into documents
            (id, org_id, document_group_id, name, doc_type, storage_path, size_bytes)
          values (${UNLINKED}, 'org_a', gen_random_uuid(), 'Procedimento do escritório', 'Procedimento',
             'org_a/fixture/procedimento.pdf', 10)`;
        await seedLinked(linkedIn.ges, "ges", I.gesA);
        await seedLinked(linkedIn.risk, "risk", I.riskA);
        await seedLinked(linkedIn.art, "responsible_technician", I.pgrA);
        await seedLinked(linkedOut.ges, "ges", X.gesA2);
        await seedLinked(linkedOut.risk, "risk", X.riskA2);
        await seedLinked(linkedOut.art, "responsible_technician", X.pgrA2);
      });

      const listIds = async (user: User) => {
        const response = await listDocuments(request("documents?pageSize=100", user));
        expect(response.status).toBe(200);
        return (await response.json()).rows.map(
          (row: { id: string }) => row.id,
        ) as string[];
      };

      it("a lista do colaborador traz só os vínculos do escopo e os documentos sem vínculo", async () => {
        const visible = [FOR_A.document, UNLINKED, ...Object.values(linkedIn)];
        const hidden = [FOR_A2.document, ...Object.values(linkedOut)];
        const ids = await listIds(SCOPED);
        expect(ids).toEqual(expect.arrayContaining(visible));
        for (const id of hidden) expect(ids).not.toContain(id);
        expect(await listIds(OWNER)).toEqual(
          expect.arrayContaining([...visible, ...hidden]),
        );
      });

      it("documento sem vínculo segue do escritório inteiro (download)", async () => {
        const download = (user: User) =>
          documentDownload(
            request(`documents/${UNLINKED}/download`, user),
            params({ id: UNLINKED }),
          );
        expect((await download(SCOPED)).status).toBe(200);
        expect((await download(OWNER)).status).toBe(200);
        await admin`update company_modules set enabled = false where org_id = 'org_a' and module = 'pgr'`;
        expect((await download(OWNER)).status).toBe(200);
      });

      it("upload no GED pelo colaborador: vínculo no escopo grava; fora dele é recusado", async () => {
        const upload = (relatedEntityId?: string) => {
          const form = new FormData();
          form.set(
            "file",
            new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "a.pdf", {
              type: "application/pdf",
            }),
          );
          form.set("name", "Anexo do PGR");
          form.set("docType", "Anexo");
          if (relatedEntityId) {
            form.set("relatedEntityType", "pgr");
            form.set("relatedEntityId", relatedEntityId);
          }
          return createDocumentRoute(
            new NextRequest("http://localhost/api/v1/documents", {
              method: "POST",
              body: form,
              headers: {
                "x-dev-tenant": "org_a",
                "x-dev-user": X.scoped,
                "x-dev-role": "collaborator",
              },
            }),
          );
        };
        expect((await upload(I.pgrA)).status).toBe(201);
        expect((await upload()).status).toBe(201);
        jest.mocked(removeDocumentObject).mockClear();
        expect((await upload(X.pgrA2)).status).toBe(403);
        // O objeto já enviado ao Storage é removido quando o banco recusa a linha (sem órfão).
        expect(removeDocumentObject).toHaveBeenCalledTimes(1);
        const [{ n }] = await admin`select count(*)::int as n from documents
          where related_entity_type = 'pgr' and related_entity_id = ${X.pgrA2}`;
        expect(n).toBe(1);
      });

      it("arquivar o PGR emitido: o colaborador grava no escopo; fora dele, a RLS recusa", async () => {
        const archive = (pgrId: string) =>
          runAsActor(X.scoped, () =>
            withOrg("org_a", (tx) =>
              insertFinalIssueDocument(tx, scopedCtx, pgrId, {
                documentGroupId: randomUUID(),
                name: "PGR emitido.docx",
                storagePath: `org_a/fixture/${randomUUID()}.docx`,
                sizeBytes: 10,
              }),
            ),
          );
        await expect(archive(I.pgrA)).resolves.toEqual(expect.any(String));
        const refused = await archive(X.pgrA2).then(
          () => null,
          (error: unknown) => toActionError(error)?.code,
        );
        expect(refused).toBe("FORBIDDEN");
      });

      it("worker de lote (withOrg, sem ator) grava e conclui o documento do PGR", async () => {
        const { documentId, jobId } = await enqueuePgrPdf("org_a", X.pgrA2, {
          format: "docx",
        });
        const [job] =
          await admin`select id, org_id as "orgId", payload from jobs where id = ${jobId}`;
        await processPdfBatchJob(job as unknown as Job);
        const [doc] = await admin`select status from documents where id = ${documentId}`;
        expect(doc.status).toBe("ready");
      });

      it("worker: descarte com o serviço desligado não vê a linha e avisa (false)", async () => {
        const { documentId, jobId } = await enqueuePgrPdf("org_a", X.pgrA2, {
          format: "docx",
        });
        const [job] =
          await admin`select id, org_id as "orgId", payload from jobs where id = ${jobId}`;
        await admin`update company_modules set enabled = false
          where company_id = ${X.companyA2} and module = 'pgr'`;
        await expect(discardPdfBatchDocument(job as unknown as Job)).resolves.toBe(false);
        // Fica em generating até o serviço voltar; o worker registra `discard_skipped`.
        const [doc] = await admin`select status from documents where id = ${documentId}`;
        expect(doc.status).toBe("generating");
      });

      it("tipo de vínculo sem regra própria fica invisível (else false)", async () => {
        const future = "33333333-3333-4333-8333-0000000002c9";
        await seedLinked(future, "future_entity", I.pgrA);
        expect(await listIds(OWNER)).not.toContain(future);
        expect(
          (
            await documentDownload(
              request(`documents/${future}/download`, OWNER),
              params({ id: future }),
            )
          ).status,
        ).toBe(404);
      });
    });

    describe("GET /reports/{type} (relatório do escritório, sem id de empresa)", () => {
      const report = (type: string) =>
        reportPdf(request(`reports/${type}`, OWNER), params({ type }));

      it("equipe recebe o PDF; tipo desconhecido → 404", async () => {
        jest.mocked(requireOfficeStaff).mockResolvedValue({
          tenantId: "org_a",
          userId: X.owner,
          role: "owner",
          plan: "free",
        });
        expect((await report("organization-summary")).status).toBe(200);
        expect((await report("nao-existe")).status).toBe(404);
      });

      it("papel client → 403", async () => {
        jest.mocked(requireOfficeStaff).mockRejectedValue(new ForbiddenError());
        expect((await report("organization-summary")).status).toBe(403);
      });
    });

    describe("período de teste (emission-gate): só a emissão do PGR trava", () => {
      beforeEach(async () => {
        process.env.COMMERCIAL_CATALOG_ENABLED = "true";
        await admin`insert into commercial_trials (org_id, company_id, started_at, ends_at, days, started_by)
        values ('org_a', ${I.companyA}, now() - interval '1 day', now() + interval '14 days', 15, ${X.owner})`;
      });

      it("emissão final do DOCX → 402 EMISSION_BLOCKED", async () => {
        const response = await pgrDocxPost(
          request(`pgr/${I.pgrA}/docx`, OWNER, {
            method: "POST",
            body: { format: "docx", purpose: "issue" },
          }),
          params({ id: I.pgrA }),
        );
        expect(response.status).toBe(402);
        expect((await response.json()).error.code).toBe("EMISSION_BLOCKED");
      });

      it("o PDF do PGR passa pelo mesmo gate → 402", async () => {
        const response = await pgrPdf(
          request(`pgr/${I.pgrA}/pdf`, OWNER),
          params({ id: I.pgrA }),
        );
        expect(response.status).toBe(402);
      });

      it("prévia do DOCX segue liberada", async () => {
        const response = await pgrDocxGet(
          request(`pgr/${I.pgrA}/docx`, OWNER),
          params({ id: I.pgrA }),
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("x-pgr-purpose")).toBe("preview");
      });

      it("ASO, PCMSO e demais documentos da Medicina não têm gate (regra fica para a NOB-131)", async () => {
        for (const route of ROUTES.filter((r) => r.module === "medicine"))
          expect([route.route, (await route.call(OWNER, FOR_A)).status]).toEqual([
            route.route,
            200,
          ]);
      });

      it("empresa sem período de teste emite normalmente (o gate só olha a própria empresa)", async () => {
        const response = await pgrPdf(
          request(`pgr/${X.pgrA2}/pdf`, OWNER),
          params({ id: X.pgrA2 }),
        );
        expect(response.status).toBe(200);
      });
    });
  },
);
