/**
 * NOB-110 (F2d, frente 1; NR-7 7.5.19.3): complementar realizado SEM exame clínico tem o resultado
 * entregue ao trabalhador mediante recibo. Em `39935dc4` (topo da F2c) não havia onde registrar o
 * complementar avulso nem a entrega do resultado: o único caminho era `health_exam_procedures`,
 * preso a um exame que exige aptidão (`aptitude NOT NULL`), ou seja, aptidão declarada sem exame
 * clínico (reprodução em `91b01e16`). Agora (0112): registro do avulso sem ASO nem aptidão, recibo
 * de entrega com retrato congelado (SHA-256), entrega só com resultado disponível, anulação
 * auditada, sem DELETE, e sigilo do resultado (nada de resultado nas tabelas, nas respostas nem
 * no recibo; perfil cliente bloqueado). Núcleo, Server Action, REST e SQL direto do `app_runtime`.
 * Storage e Gotenberg simulados; banco, RLS e gatilhos reais. Dados fictícios.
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
jest.mock("@/shared/integrations/pdf/gotenberg", () => ({ htmlToPdf: jest.fn() }));
jest.mock("@/shared/integrations/storage/documents-storage", () => {
  const actual = jest.requireActual("@/shared/integrations/storage/documents-storage");
  return {
    resultReceiptEvidencePath: actual.resultReceiptEvidencePath,
    SIGNED_DOWNLOAD_URL_TTL_SECONDS: actual.SIGNED_DOWNLOAD_URL_TTL_SECONDS,
    putAsoDeliveryEvidence: jest.fn(),
    removeDocumentObject: jest.fn(),
    getSignedDownloadUrl: jest.fn(),
  };
});

import { ForbiddenError } from "@/shared/auth/errors";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import {
  getSignedDownloadUrl,
  putAsoDeliveryEvidence,
  removeDocumentObject,
} from "@/shared/integrations/storage/documents-storage";
import { resultReceiptContentHash } from "@/shared/domains/medicine/result-receipt-content";
import type { ResultReceiptContent } from "@/shared/domains/medicine/result-receipt-content";
import { deleteCompany } from "@/shared/db/repositories/companies";
import { deleteEmployee } from "@/shared/db/repositories/employees";
import { listHealthExams } from "@/shared/db/repositories/health-exams";
import { loadNominalScheduleSources } from "@/shared/db/repositories/nominal-schedule";
import {
  annulStandaloneProcedure,
  createStandaloneProcedure,
  getStandaloneProcedure,
  listResultReceipts,
  listStandaloneProcedures,
  recordResultReceipt,
  renderResultReceiptPdf,
  resultReceiptEvidenceDownload,
  updateStandaloneProcedure,
  voidResultReceipt,
} from "@/shared/server/medicine/standalone-procedures-core";
import {
  createStandaloneProcedureAction,
  listStandaloneProceduresAction,
  recordResultReceiptAction,
} from "@/shared/server/actions/medicine/standalone-procedures";
import * as listRoute from "@/app/api/v1/standalone-procedures/route";
import * as itemRoute from "@/app/api/v1/standalone-procedures/[id]/route";
import * as annulRoute from "@/app/api/v1/standalone-procedures/[id]/annulment/route";
import * as dependentsRoute from "@/app/api/v1/standalone-procedures/[id]/dependents/route";
import * as receiptsRoute from "@/app/api/v1/standalone-procedures/[id]/result-receipts/route";
import * as voidRoute from "@/app/api/v1/standalone-procedures/[id]/result-receipts/[receiptId]/void/route";
import * as pdfRoute from "@/app/api/v1/result-receipts/[id]/pdf/route";
import * as evidenceRoute from "@/app/api/v1/result-receipts/[id]/evidence/route";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const staff: TenantContext = { ...owner, userId: "staff", role: "collaborator" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COMPANY_A2 = "aaaaaaaa-0000-4000-8000-0000000f2d01";
const EMPLOYEE_A2 = "aaaaaaaa-0000-4000-8000-0000000f2d02";
const CLINIC = "aaaaaaaa-0000-4000-8000-0000000f2d03";
const REASON = "Registro lançado no trabalhador errado (fictício).";

const base = { employeeId: I.employeeA, code: "0281", performedAt: "2026-09-10" };
const delivered = (overrides: Record<string, string | undefined> = {}) => ({
  kind: "delivered",
  occurredAt: "2026-09-15T10:30",
  method: "physical_copy",
  deliveredByKind: "health_team",
  deliveredByName: "Técnica Fictícia",
  ...overrides,
});
const form = (fields: Record<string, string | undefined>, evidence?: File) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) f.set(k, v);
  if (evidence) f.set("evidence", evidence);
  return f;
};
const pdfFile = (text = "recibo assinado fictício") =>
  new File([`%PDF-1.7\n${text}\n%%EOF`], "recibo.pdf", { type: "application/pdf" });

function req(
  url: string,
  role: string,
  method = "GET",
  body?: unknown,
  tenant = "org_a",
  user?: string,
) {
  const isForm = body instanceof FormData;
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: {
      "x-dev-tenant": tenant,
      "x-dev-role": role,
      "x-dev-user":
        user ??
        (tenant === "org_b"
          ? "owner-b"
          : role === "owner"
            ? "owner"
            : role === "collaborator"
              ? "staff"
              : role),
      ...(isForm || body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
  });
}
const params = <T extends Record<string, string>>(p: T) => ({
  params: Promise.resolve(p),
});

(enabled ? describe : describe.skip)(
  "F2d: complementar sem exame clínico e recibo de entrega do resultado (NR-7 7.5.19.3)",
  () => {
    let admin: Sql;
    let runtime: Sql;
    const oldEnv = { ...process.env };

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
      process.env = oldEnv;
      await runtime?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      jest.clearAllMocks();
      for (const fn of [putAsoDeliveryEvidence, removeDocumentObject])
        (fn as jest.Mock).mockResolvedValue(undefined);
      (getSignedDownloadUrl as jest.Mock).mockResolvedValue(
        "https://storage.example.test/s",
      );
      (htmlToPdf as jest.Mock).mockResolvedValue(Buffer.from("%PDF-1.7 fictício"));
      (requireOfficeStaff as jest.Mock).mockResolvedValue(owner);
      await seedPgrBase(admin);
      await admin`insert into users (id, email) values ('owner','o@example.test'), ('staff','s@example.test'), ('client','c@example.test'), ('owner-b','b@example.test')`;
      await admin`insert into org_memberships (org_id, user_id, role) values ('org_a','owner','owner'), ('org_a','staff','collaborator'), ('org_a','client','org:client'), ('org_b','owner-b','owner')`;
      await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_A2}, 'org_a', '33444555000166', 'A2 Ltda')`;
      await admin`insert into company_modules (org_id, company_id, module, enabled) values ('org_a', ${COMPANY_A2}, 'medicine', true)`;
      await admin`insert into employees (id, org_id, company_id, full_name, cpf) values (${EMPLOYEE_A2}, 'org_a', ${COMPANY_A2}, 'Func A2', '11122233344')`;
      await admin`insert into clinics (id, org_id, name) values (${CLINIC}, 'org_a', 'Clínica Fictícia')`;
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });

    const asRuntime = <T>(
      actor: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
      org = "org_a",
    ) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', ${org}, true), set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      });
    const sqlError = async (p: Promise<unknown>) => {
      try {
        await p;
        return "OK";
      } catch (e) {
        const err = e as { code?: string; constraint_name?: string };
        return err.constraint_name ? `${err.code}:${err.constraint_name}` : err.code;
      }
    };
    const errorCode = async (p: Promise<unknown>) => {
      try {
        await p;
        return "OK";
      } catch (e) {
        return (e as { code?: string; name?: string }).code ?? (e as Error).name;
      }
    };
    const available = async (ctx = staff) => {
      const row = await createStandaloneProcedure(ctx, {
        ...base,
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
      });
      return row;
    };

    it("reprodução invertida: há onde registrar o avulso e o recibo; o avulso não exige aptidão", async () => {
      const [t] =
        await admin`select to_regclass('public.standalone_complementary_procedures') as a, to_regclass('public.complementary_result_receipts') as b`;
      expect(t.a).not.toBeNull();
      expect(t.b).not.toBeNull();
      await expect(
        admin`insert into public.health_exams (org_id, employee_id, exam_type, performed_at)
          values ('org_a', ${I.employeeA}, 'periodic', '2026-09-10')`,
      ).rejects.toMatchObject({ code: "23502", column_name: "aptitude" });
      const row = await createStandaloneProcedure(staff, base);
      expect(row).toMatchObject({
        companyId: I.companyA,
        employeeId: I.employeeA,
        procedureCode: "0281",
        resultStatus: "pending",
        createdBy: "staff",
      });
      expect(row).not.toHaveProperty("aptitude");
    });

    it("cria por owner e colaborador (Action e REST 201); 0295 e trabalhador de outro tenant recusados", async () => {
      const byOwner = await createStandaloneProcedureAction({ ...base, code: "0693" });
      expect(byOwner).toMatchObject({ ok: true, data: { createdBy: "owner" } });
      (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
      const byStaff = await createStandaloneProcedureAction({
        ...base,
        code: "9999",
        otherDescription: "Teste fictício",
        clinicId: CLINIC,
      });
      expect(byStaff).toMatchObject({
        ok: true,
        data: { createdBy: "staff", clinicId: CLINIC },
      });
      const rest = await listRoute.POST(
        req("/api/v1/standalone-procedures", "collaborator", "POST", base),
      );
      expect(rest.status).toBe(201);
      const dup = await listRoute.POST(
        req("/api/v1/standalone-procedures", "owner", "POST", base),
      );
      expect(dup.status).toBe(409);
      const clinical = await listRoute.POST(
        req("/api/v1/standalone-procedures", "owner", "POST", { ...base, code: "0295" }),
      );
      expect(clinical.status).toBe(422);
      const otherTenantWorker = await listRoute.POST(
        req("/api/v1/standalone-procedures", "owner", "POST", {
          ...base,
          employeeId: I.employeeB,
        }),
      );
      expect(otherTenantWorker.status).toBe(422);
      expect((await otherTenantWorker.json()).error.code).toBe("FK_NOT_FOUND");
      const malformed = await listRoute.POST(
        new NextRequest("http://localhost/api/v1/standalone-procedures", {
          method: "POST",
          headers: {
            "x-dev-tenant": "org_a",
            "x-dev-role": "owner",
            "x-dev-user": "owner",
            "content-type": "application/json",
          },
          body: "{",
        }),
      );
      expect(malformed.status).toBe(422);
    });

    it("perfil cliente: 403 no REST e FORBIDDEN na Action, em leitura e escrita", async () => {
      const row = await available();
      for (const r of [
        await listRoute.GET(req("/api/v1/standalone-procedures", "client")),
        await listRoute.POST(
          req("/api/v1/standalone-procedures", "client", "POST", base),
        ),
        await itemRoute.GET(
          req(`/api/v1/standalone-procedures/${row.id}`, "client"),
          params({ id: row.id }),
        ),
        await receiptsRoute.GET(
          req(`/api/v1/standalone-procedures/${row.id}/result-receipts`, "client"),
          params({ id: row.id }),
        ),
      ])
        expect(r.status).toBe(403);
      (requireOfficeStaff as jest.Mock).mockRejectedValue(new ForbiddenError());
      expect(await listStandaloneProceduresAction()).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      expect(await recordResultReceiptAction(row.id, form(delivered()))).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      // SQL direto com o ator cliente: não grava avulso nem recibo.
      expect(
        await sqlError(
          asRuntime(
            "client",
            (tx) =>
              tx`insert into public.standalone_complementary_procedures (org_id, company_id, employee_id, procedure_code, performed_at, created_by, updated_by)
              values ('org_a', ${I.companyA}, ${I.employeeA}, '0693', '2026-09-10', 'client', 'client')`,
          ),
        ),
      ).toBe("42501");
      expect(
        await sqlError(
          asRuntime(
            "client",
            (tx) =>
              tx`insert into public.complementary_result_receipts (id, org_id, company_id, employee_id, procedure_id, kind, occurred_at, recorded_by)
              values (gen_random_uuid(), 'org_a', ${I.companyA}, ${I.employeeA}, ${row.id}, 'physical_copy_requested', now(), 'client')`,
          ),
        ),
      ).toBe("42501");
    });

    it("outro tenant: 404 em leitura, alteração, anulação, recibo, PDF e comprovante", async () => {
      const row = await available();
      const receipt = await recordResultReceipt(
        staff,
        row.id,
        delivered({ evidenceKind: "signed_receipt" }),
        pdfFile(),
      );
      expect(await errorCode(getStandaloneProcedure(ownerB, row.id))).toBe("NOT_FOUND");
      expect(
        await errorCode(
          updateStandaloneProcedure(ownerB, row.id, { resultStatus: "pending" }),
        ),
      ).toBe("NOT_FOUND");
      expect(
        await errorCode(annulStandaloneProcedure(ownerB, row.id, { reason: REASON })),
      ).toBe("NOT_FOUND");
      expect(
        await errorCode(recordResultReceipt(ownerB, row.id, delivered(), null)),
      ).toBe("NOT_FOUND");
      expect(await errorCode(renderResultReceiptPdf(ownerB, receipt.id))).toBe(
        "NOT_FOUND",
      );
      expect(await errorCode(resultReceiptEvidenceDownload(ownerB, receipt.id))).toBe(
        "NOT_FOUND",
      );
      const rest = await itemRoute.GET(
        req(
          `/api/v1/standalone-procedures/${row.id}`,
          "owner",
          "GET",
          undefined,
          "org_b",
        ),
        params({ id: row.id }),
      );
      expect(rest.status).toBe(404);
      expect((await listStandaloneProcedures(ownerB)).total).toBe(0);
      expect(
        await asRuntime(
          "owner-b",
          (tx) => tx`select count(*)::int as n from public.complementary_result_receipts`,
          "org_b",
        ),
      ).toEqual([{ n: 0 }]);
    });

    it("trabalhador de outra empresa: o banco recusa a empresa incoerente (SQL direto)", async () => {
      expect(
        await sqlError(
          asRuntime(
            "staff",
            (tx) =>
              tx`insert into public.standalone_complementary_procedures (org_id, company_id, employee_id, procedure_code, performed_at, created_by, updated_by)
              values ('org_a', ${I.companyA}, ${EMPLOYEE_A2}, '0693', '2026-09-10', 'staff', 'staff')`,
          ),
        ),
      ).toBe("42501");
      const row = await createStandaloneProcedure(staff, {
        ...base,
        employeeId: EMPLOYEE_A2,
      });
      expect(row.companyId).toBe(COMPANY_A2);
    });

    it("resultado pendente: entrega recusada (núcleo, Action, REST e SQL direto); pedido de via física aceito", async () => {
      const row = await createStandaloneProcedure(staff, base);
      await expect(
        recordResultReceipt(staff, row.id, delivered(), null),
      ).rejects.toMatchObject({
        code: "VALIDATION",
      });
      (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
      expect(await recordResultReceiptAction(row.id, form(delivered()))).toMatchObject({
        ok: false,
        error: { code: "VALIDATION" },
      });
      const rest = await receiptsRoute.POST(
        req(
          `/api/v1/standalone-procedures/${row.id}/result-receipts`,
          "collaborator",
          "POST",
          form(delivered()),
          "org_a",
          "staff",
        ),
        params({ id: row.id }),
      );
      expect(rest.status).toBe(422);
      expect(
        await sqlError(
          asRuntime(
            "staff",
            (tx) =>
              tx`insert into public.complementary_result_receipts (id, org_id, company_id, employee_id, procedure_id, kind, occurred_at, method, delivered_by_kind, delivered_by_name, content, content_sha256, recorded_by)
              values (gen_random_uuid(), 'org_a', ${I.companyA}, ${I.employeeA}, ${row.id}, 'delivered', '2026-09-15T13:30:00Z', 'physical_copy', 'office', 'Fulana Fictícia', '{}'::jsonb, ${"a".repeat(64)}, 'staff')`,
          ),
        ),
      ).toBe("42501");
      const request = await recordResultReceipt(
        staff,
        row.id,
        { kind: "physical_copy_requested", occurredAt: "2026-09-11T09:00" },
        null,
      );
      expect(request.kind).toBe("physical_copy_requested");
      const detail = await getStandaloneProcedure(staff, row.id);
      expect(detail.summary).toMatchObject({
        state: "pending_result",
        physicalCopyPending: true,
      });
      expect(detail.summary.deliveryBlockedReason).toMatch(/pendente/);
    });

    it("entrega: retrato congelado com SHA-256, PDF do retrato arquivado, sem resultado; situação muda", async () => {
      const row = await createStandaloneProcedure(staff, base);
      const put = await itemRoute.PUT(
        req(
          `/api/v1/standalone-procedures/${row.id}`,
          "collaborator",
          "PUT",
          {
            resultStatus: "available",
            resultAvailableOn: "2026-09-12",
          },
          "org_a",
          "staff",
        ),
        params({ id: row.id }),
      );
      expect(put.status).toBe(200);
      expect((await getStandaloneProcedure(staff, row.id)).summary.state).toBe(
        "awaiting_delivery",
      );
      // Entrega antes do resultado disponível → recusada.
      await expect(
        recordResultReceipt(
          staff,
          row.id,
          delivered({ occurredAt: "2026-09-11T10:00" }),
          null,
        ),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      const rest = await receiptsRoute.POST(
        req(
          `/api/v1/standalone-procedures/${row.id}/result-receipts`,
          "collaborator",
          "POST",
          form(
            delivered({
              method: "digital_copy",
              channelDescription: "E-mail pessoal fictício",
            }),
          ),
          "org_a",
          "staff",
        ),
        params({ id: row.id }),
      );
      expect(rest.status).toBe(201);
      const receipt = await rest.json();
      expect(receipt).toMatchObject({
        kind: "delivered",
        hasEvidence: false,
        recordedBy: "staff",
      });
      expect(receipt).not.toHaveProperty("evidencePath");
      expect(receipt).not.toHaveProperty("content");
      const [stored] =
        await admin`select content, content_sha256 from complementary_result_receipts where id = ${receipt.id}`;
      expect(resultReceiptContentHash(stored.content as ResultReceiptContent)).toBe(
        stored.content_sha256,
      );
      expect(stored.content).toMatchObject({
        worker: { fullName: "Func A", cpf: "12345678901" },
        // v2 (F6c1): tipo + número da inscrição escolhida.
        company: {
          razaoSocial: "A Ltda",
          registrationType: "cnpj",
          registration: "11222333000181",
        },
        procedure: {
          code: "0281",
          name: "Audiometria tonal ocupacional",
          performedAt: "2026-09-10",
        },
        delivery: {
          method: "digital_copy",
          channelDescription: "E-mail pessoal fictício",
          deliveredByKind: "health_team",
          deliveredByName: "Técnica Fictícia",
        },
        statement: "Recebi o resultado do exame acima.",
      });
      // O retrato não muda com o cadastro de hoje.
      await admin`update employees set full_name = 'Nome Alterado' where id = ${I.employeeA}`;
      const pdf = await pdfRoute.GET(
        req(`/api/v1/result-receipts/${receipt.id}/pdf`, "owner"),
        params({ id: receipt.id }),
      );
      expect(pdf.status).toBe(200);
      expect(pdf.headers.get("content-type")).toBe("application/pdf");
      const [html] = (htmlToPdf as jest.Mock).mock.calls[0];
      expect(html).toContain("Func A");
      expect(html).not.toContain("Nome Alterado");
      expect(html).toContain("Assinatura do trabalhador");
      expect(html).not.toMatch(/<img|data:image|inapto|interpreta/i);
      expect((await getStandaloneProcedure(staff, row.id)).summary.state).toBe(
        "delivered_registered",
      );
      // Conteúdo adulterado: o PDF não sai.
      await admin`update complementary_result_receipts set content = jsonb_set(content, '{worker,fullName}', '"Outro"') where id = ${receipt.id}`;
      await expect(renderResultReceiptPdf(owner, receipt.id)).rejects.toMatchObject({
        code: "VALIDATION",
      });
      // Pedido de via física não tem recibo para imprimir.
      const request = await recordResultReceipt(
        staff,
        row.id,
        { kind: "physical_copy_requested", occurredAt: "2026-09-16T09:00" },
        null,
      );
      const noPdf = await pdfRoute.GET(
        req(`/api/v1/result-receipts/${request.id}/pdf`, "owner"),
        params({ id: request.id }),
      );
      expect(noPdf.status).toBe(422);
      expect((await getStandaloneProcedure(staff, row.id)).summary.state).toBe(
        "physical_copy_requested",
      );
    });

    it("comprovante: tipo pelos bytes, recibo assinado comprova, URL curta e caminho nunca exposto", async () => {
      const row = await available();
      await expect(
        recordResultReceipt(
          staff,
          row.id,
          delivered({ evidenceKind: "signed_receipt" }),
          new File(["não é pdf"], "x.pdf", { type: "application/pdf" }),
        ),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(
        recordResultReceipt(staff, row.id, delivered(), pdfFile()),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(putAsoDeliveryEvidence).not.toHaveBeenCalled();
      const receipt = await recordResultReceipt(
        staff,
        row.id,
        delivered({ evidenceKind: "signed_receipt" }),
        pdfFile(),
      );
      expect(receipt).toMatchObject({
        hasEvidence: true,
        evidenceKind: "signed_receipt",
      });
      expect(receipt).not.toHaveProperty("evidencePath");
      const [path] = (putAsoDeliveryEvidence as jest.Mock).mock.calls[0];
      expect(path).toBe(`org_a/recibos-complementares/${row.id}/${receipt.id}.pdf`);
      const res = await evidenceRoute.GET(
        req(`/api/v1/result-receipts/${receipt.id}/evidence`, "owner"),
        params({ id: receipt.id }),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        url: "https://storage.example.test/s",
        expiresInSeconds: 60,
      });
      expect((await getStandaloneProcedure(staff, row.id)).summary.state).toBe(
        "delivered_proven",
      );
      // Registro recusado depois do upload (entrega antes do resultado disponível): o arquivo sai.
      await expect(
        recordResultReceipt(
          staff,
          row.id,
          delivered({ occurredAt: "2026-09-11T10:00", evidenceKind: "signed_receipt" }),
          pdfFile(),
        ),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      const [orphan] = (putAsoDeliveryEvidence as jest.Mock).mock.calls[1];
      expect(removeDocumentObject).toHaveBeenCalledWith(orphan);
    });

    it("correção: motivo obrigatório, uma por registro, original fica; correção não é corrigida", async () => {
      const row = await available();
      const receipt = await recordResultReceipt(staff, row.id, delivered(), null);
      const short = await voidRoute.POST(
        req(
          `/api/v1/standalone-procedures/${row.id}/result-receipts/${receipt.id}/void`,
          "owner",
          "POST",
          { reason: "curto" },
        ),
        params({ id: row.id, receiptId: receipt.id }),
      );
      expect(short.status).toBe(422);
      const ok = await voidRoute.POST(
        req(
          `/api/v1/standalone-procedures/${row.id}/result-receipts/${receipt.id}/void`,
          "owner",
          "POST",
          { reason: REASON },
        ),
        params({ id: row.id, receiptId: receipt.id }),
      );
      expect(ok.status).toBe(201);
      const correction = await ok.json();
      await expect(
        voidResultReceipt(staff, row.id, receipt.id, { reason: REASON }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(
        voidResultReceipt(staff, row.id, correction.id, { reason: REASON }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(
        await sqlError(
          asRuntime(
            "staff",
            (tx) =>
              tx`insert into public.complementary_result_receipts (id, org_id, company_id, employee_id, procedure_id, kind, occurred_at, voids_id, void_reason, recorded_by)
              values (gen_random_uuid(), 'org_a', ${I.companyA}, ${I.employeeA}, ${row.id}, 'voided', now(), ${correction.id}, ${REASON}, 'staff')`,
          ),
        ),
      ).toBe("23514:result_receipt_void_target");
      const list = await listResultReceipts(staff, row.id);
      expect(list.receipts.map((r) => r.kind)).toEqual(["delivered", "voided"]);
      expect(list.summary.state).toBe("awaiting_delivery");
      // Corrigida a entrega, a situação do resultado volta a poder mudar.
      await updateStandaloneProcedure(staff, row.id, { resultStatus: "pending" });
    });

    it("depois da entrega, situação e data do resultado não mudam (app e banco)", async () => {
      const row = await available();
      await recordResultReceipt(staff, row.id, delivered(), null);
      await expect(
        updateStandaloneProcedure(staff, row.id, { resultStatus: "pending" }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(
        await sqlError(
          admin`update standalone_complementary_procedures set result_status = 'pending', result_available_on = null where id = ${row.id}`,
        ),
      ).toBe("23514:standalone_procedure_result_delivered");
      // A clínica continua editável.
      const updated = await updateStandaloneProcedure(staff, row.id, {
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
        clinicId: CLINIC,
      });
      expect(updated.clinicId).toBe(CLINIC);
    });

    it("SQL direto do app_runtime: sem DELETE, sem UPDATE nos recibos, colunas congeladas, anulação só pelo evento", async () => {
      const row = await available();
      const receipt = await recordResultReceipt(staff, row.id, delivered(), null);
      for (const statement of [
        (tx: postgres.TransactionSql) =>
          tx`delete from public.standalone_complementary_procedures where id = ${row.id}`,
        (tx: postgres.TransactionSql) =>
          tx`delete from public.complementary_result_receipts where id = ${receipt.id}`,
        (tx: postgres.TransactionSql) =>
          tx`update public.complementary_result_receipts set delivered_by_name = 'Outra' where id = ${receipt.id}`,
        (tx: postgres.TransactionSql) =>
          tx`update public.standalone_complementary_procedures set procedure_code = '0693' where id = ${row.id}`,
        (tx: postgres.TransactionSql) =>
          tx`update public.standalone_complementary_procedures set annulled_at = now(), annulled_by = 'staff', annulment_reason = ${REASON} where id = ${row.id}`,
      ])
        expect(await sqlError(asRuntime("staff", statement))).toBe("42501");
      // Mesmo o dono do banco não muda o congelado nem anula fora do evento (gatilho).
      expect(
        await sqlError(
          admin`update standalone_complementary_procedures set performed_at = '2026-09-01' where id = ${row.id}`,
        ),
      ).toBe("23514:standalone_procedure_frozen");
      expect(
        await sqlError(
          admin`update standalone_complementary_procedures set annulled_at = now(), annulled_by = 'x', annulment_reason = ${REASON} where id = ${row.id}`,
        ),
      ).toBe("23514:standalone_procedure_annulment_via_event");
      // Data futura recusada no banco.
      expect(
        await sqlError(
          asRuntime(
            "staff",
            (tx) =>
              tx`insert into public.standalone_complementary_procedures (org_id, company_id, employee_id, procedure_code, performed_at, created_by, updated_by)
              values ('org_a', ${I.companyA}, ${I.employeeA}, '0693', '2999-01-01', 'staff', 'staff')`,
          ),
        ),
      ).toBe("23514:standalone_procedure_future_date");
      // Autoria do recibo: outro ator recusado.
      expect(
        await sqlError(
          asRuntime(
            "staff",
            (tx) =>
              tx`insert into public.complementary_result_receipts (id, org_id, company_id, employee_id, procedure_id, kind, occurred_at, recorded_by)
              values (gen_random_uuid(), 'org_a', ${I.companyA}, ${I.employeeA}, ${row.id}, 'physical_copy_requested', now(), 'owner')`,
          ),
        ),
      ).toBe("42501");
    });

    it("anulação: com motivo, recibos ficam, nada novo é registrado; dependentes contam os recibos", async () => {
      const row = await available();
      const receipt = await recordResultReceipt(staff, row.id, delivered(), null);
      await recordResultReceipt(
        staff,
        row.id,
        { kind: "physical_copy_requested", occurredAt: "2026-09-16T09:00" },
        null,
      );
      const deps = await dependentsRoute.GET(
        req(`/api/v1/standalone-procedures/${row.id}/dependents`, "owner"),
        params({ id: row.id }),
      );
      expect(await deps.json()).toEqual({
        resultReceipts: 2,
        deliveries: 1,
        physicalCopyRequests: 1,
        corrections: 0,
      });
      const shortReason = await annulRoute.POST(
        req(`/api/v1/standalone-procedures/${row.id}/annulment`, "owner", "POST", {
          reason: "curto",
        }),
        params({ id: row.id }),
      );
      expect(shortReason.status).toBe(422);
      const clientTry = await annulRoute.POST(
        req(`/api/v1/standalone-procedures/${row.id}/annulment`, "client", "POST", {
          reason: REASON,
        }),
        params({ id: row.id }),
      );
      expect(clientTry.status).toBe(403);
      const annul = await annulRoute.POST(
        req(
          `/api/v1/standalone-procedures/${row.id}/annulment`,
          "collaborator",
          "POST",
          { reason: REASON },
          "org_a",
          "staff",
        ),
        params({ id: row.id }),
      );
      expect(annul.status).toBe(201);
      expect(await annul.json()).toMatchObject({
        entityType: "standalone_procedure",
        action: "annulled",
        actorUserId: "staff",
      });
      const detail = await getStandaloneProcedure(staff, row.id);
      expect(detail).toMatchObject({ annulledBy: "staff", annulmentReason: REASON });
      expect(detail.summary.state).toBe("annulled");
      expect(detail.receipts).toHaveLength(2);
      await expect(
        recordResultReceipt(staff, row.id, delivered(), null),
      ).rejects.toMatchObject({
        code: "VALIDATION",
      });
      await expect(
        voidResultReceipt(staff, row.id, receipt.id, { reason: REASON }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(
        updateStandaloneProcedure(staff, row.id, {
          resultStatus: "available",
          resultAvailableOn: "2026-09-12",
          clinicId: CLINIC,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(
        annulStandaloneProcedure(staff, row.id, { reason: REASON }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(
        await sqlError(
          asRuntime(
            "staff",
            (tx) =>
              tx`insert into public.complementary_result_receipts (id, org_id, company_id, employee_id, procedure_id, kind, occurred_at, recorded_by)
              values (gen_random_uuid(), 'org_a', ${I.companyA}, ${I.employeeA}, ${row.id}, 'physical_copy_requested', now(), 'staff')`,
          ),
        ),
      ).toBe("42501");
      // Fora das listas ativas; volta com includeAnnulled ou pelo filtro "annulled".
      expect((await listStandaloneProcedures(staff)).total).toBe(0);
      expect(
        (await listStandaloneProcedures(staff, { includeAnnulled: true })).total,
      ).toBe(1);
      expect(
        (await listStandaloneProcedures(staff, { status: "annulled" })).rows[0].state,
      ).toBe("annulled");
      // Reativação: só o administrador (policy da 0108); o mesmo registro pode ser lançado de novo
      // enquanto anulado (unicidade só entre ativos).
      expect(
        await sqlError(
          asRuntime(
            "staff",
            (tx) =>
              tx`insert into public.health_record_lifecycle_events (org_id, company_id, entity_type, entity_id, action, reason, actor_user_id)
              values ('org_a', ${I.companyA}, 'standalone_procedure', ${row.id}, 'reinstated', ${REASON}, 'staff')`,
          ),
        ),
      ).toBe("42501");
      await asRuntime(
        "owner",
        (tx) =>
          tx`insert into public.health_record_lifecycle_events (org_id, company_id, entity_type, entity_id, action, reason, actor_user_id)
          values ('org_a', ${I.companyA}, 'standalone_procedure', ${row.id}, 'reinstated', ${REASON}, 'owner')`,
      );
      expect((await getStandaloneProcedure(staff, row.id)).annulledAt).toBeNull();
    });

    it("lista: filtros por trabalhador, empresa e situação; situação da lista = situação do detalhe", async () => {
      const pending = await createStandaloneProcedure(staff, base);
      const awaiting = await createStandaloneProcedure(staff, {
        ...base,
        code: "0693",
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
      });
      const proven = await createStandaloneProcedure(staff, {
        ...base,
        code: "0583",
        resultStatus: "available",
        resultAvailableOn: "2026-09-12",
      });
      await recordResultReceipt(
        staff,
        proven.id,
        delivered({ evidenceKind: "signed_receipt" }),
        pdfFile(),
      );
      const other = await createStandaloneProcedure(staff, {
        ...base,
        employeeId: EMPLOYEE_A2,
      });
      const all = await listStandaloneProcedures(staff);
      expect(all.total).toBe(4);
      for (const row of all.rows)
        expect(row.state).toBe(
          (await getStandaloneProcedure(staff, row.id)).summary.state,
        );
      expect(Object.fromEntries(all.rows.map((r) => [r.id, r.state]))).toEqual({
        [pending.id]: "pending_result",
        [awaiting.id]: "awaiting_delivery",
        [proven.id]: "delivered_proven",
        [other.id]: "pending_result",
      });
      expect(
        (await listStandaloneProcedures(staff, { status: "pending_result" })).rows
          .map((r) => r.id)
          .sort(),
      ).toEqual([pending.id, other.id].sort());
      expect(
        (await listStandaloneProcedures(staff, { companyId: COMPANY_A2 })).rows,
      ).toEqual([
        expect.objectContaining({
          id: other.id,
          companyName: "A2 Ltda",
          employeeName: "Func A2",
        }),
      ]);
      expect(
        (await listStandaloneProcedures(staff, { employeeId: I.employeeA })).total,
      ).toBe(3);
      const rest = await listRoute.GET(
        req("/api/v1/standalone-procedures?status=delivered_proven&pageSize=1", "owner"),
      );
      expect(rest.status).toBe(200);
      expect(await rest.json()).toMatchObject({ total: 1, rows: [{ id: proven.id }] });
      const badStatus = await listRoute.GET(
        req("/api/v1/standalone-procedures?status=x", "owner"),
      );
      expect(badStatus.status).toBe(422);
    });

    it("sigilo: nenhuma coluna, resposta ou recibo com resultado, interpretação, aptidão ou CID", async () => {
      const columns =
        await admin`select table_name, column_name from information_schema.columns
        where table_schema = 'public' and table_name in ('standalone_complementary_procedures','complementary_result_receipts')`;
      expect(columns.length).toBeGreaterThan(20);
      for (const c of columns)
        expect(c.column_name).not.toMatch(
          /interpret|aptitude|cid|diagnos|finding|notes|laudo|result_value|^result$/,
        );
      const row = await available();
      const receipt = await recordResultReceipt(staff, row.id, delivered(), null);
      const forbidden =
        /"(resultInterpretation|interpretation|aptitude|cid|diagnosis|notes|content|evidencePath)"/;
      const detail = await itemRoute.GET(
        req(`/api/v1/standalone-procedures/${row.id}`, "owner"),
        params({ id: row.id }),
      );
      expect(JSON.stringify(await detail.json())).not.toMatch(forbidden);
      const list = await listRoute.GET(req("/api/v1/standalone-procedures", "owner"));
      expect(JSON.stringify(await list.json())).not.toMatch(forbidden);
      const receipts = await receiptsRoute.GET(
        req(`/api/v1/standalone-procedures/${row.id}/result-receipts`, "owner"),
        params({ id: row.id }),
      );
      expect(JSON.stringify(await receipts.json())).not.toMatch(forbidden);
      const [stored] =
        await admin`select content from complementary_result_receipts where id = ${receipt.id}`;
      expect(JSON.stringify(stored.content)).not.toMatch(
        /interpret|aptitude|"cid"|result"/i,
      );
    });

    it("Medicina desabilitada na empresa: avulso e recibos ficam invisíveis e nada é registrado", async () => {
      const row = await available();
      await recordResultReceipt(staff, row.id, delivered(), null);
      await admin`update company_modules set enabled = false where org_id = 'org_a' and company_id = ${I.companyA} and module = 'medicine'`;
      expect((await listStandaloneProcedures(staff)).total).toBe(0);
      expect(await errorCode(getStandaloneProcedure(staff, row.id))).toBe("NOT_FOUND");
      expect(await errorCode(createStandaloneProcedure(staff, base))).toBe("FORBIDDEN");
      expect(
        await asRuntime(
          "staff",
          (tx) =>
            tx`select (select count(*)::int from public.standalone_complementary_procedures) as p, (select count(*)::int from public.complementary_result_receipts) as r`,
        ),
      ).toEqual([{ p: 0, r: 0 }]);
    });

    it("isolamento do ASO: o avulso não vira exame, complementar de exame, prévia, ASO nem S-2220", async () => {
      const row = await available();
      await recordResultReceipt(staff, row.id, delivered(), null);
      expect((await listHealthExams("org_a", { includeAnnulled: true })).total).toBe(0);
      const [counts] = await admin`select
        (select count(*)::int from health_exams) as exams,
        (select count(*)::int from health_exam_procedures) as procedures,
        (select count(*)::int from aso_documents) as previews,
        (select count(*)::int from aso_signed_documents) as signed,
        (select count(*)::int from aso_deliveries) as deliveries,
        (select count(*)::int from esocial_events) as esocial`;
      expect(counts).toEqual({
        exams: 0,
        procedures: 0,
        previews: 0,
        signed: 0,
        deliveries: 0,
        esocial: 0,
      });
    });

    it("cronograma (D1.5): avulso realizado e não anulado conta como último do procedimento", async () => {
      const row = await createStandaloneProcedure(staff, {
        ...base,
        performedAt: "2026-10-01",
      });
      const sources = await loadNominalScheduleSources(owner, I.companyA);
      expect(sources.proceduresByEmployee[I.employeeA]).toEqual([
        {
          procedureCode: "0281",
          otherDescription: null,
          performedAt: "2026-10-01",
          companyId: I.companyA,
        },
      ]);
      await annulStandaloneProcedure(staff, row.id, { reason: REASON });
      expect(
        (await loadNominalScheduleSources(owner, I.companyA)).proceduresByEmployee,
      ).toEqual({});
    });

    it("guarda: funcionário e empresa com avulso não são excluídos (IN_USE); escritório também não (23503)", async () => {
      const row = await createStandaloneProcedure(staff, {
        ...base,
        employeeId: EMPLOYEE_A2,
      });
      await recordResultReceipt(
        staff,
        row.id,
        { kind: "physical_copy_requested", occurredAt: "2026-09-11T09:00" },
        null,
      );
      expect(await errorCode(deleteEmployee("org_a", EMPLOYEE_A2))).toBe("IN_USE");
      expect(await errorCode(deleteCompany("org_a", COMPANY_A2))).toBe("IN_USE");
      expect(await sqlError(admin`delete from public.orgs where id = 'org_a'`)).toBe(
        "23503:orgs_health_records_retained",
      );
      const [last] = await asRuntime(
        "owner",
        (tx) =>
          tx`select public.health_record_last_activity('org_a', ${EMPLOYEE_A2}::uuid)::text as d`,
      );
      expect(last.d).toBe("2026-09-11");
    });
  },
);
