/**
 * NOB-130 (Frente A, auditoria final P2-B/P2-C/P2-F reclassificados como P1): o PGR assinado ou
 * publicado é documento fechado.
 *
 * - Risco, avaliação, medida, NR-17, vínculo de GES, textos e dados do próprio PGR não mudam
 *   depois da assinatura ou da publicação: o servidor recusa com VALIDATION e o banco recusa a
 *   escrita direta do `app_runtime` (backstop), sem janela de corrida.
 * - O DOCX e o PDF de PGR assinado ou publicado saem da versão congelada no ato da assinatura, nunca
 *   dos dados atuais em silêncio; a prévia de PGR em rascunho continua usando os dados atuais.
 * - Reabrir (nova solicitação de assinatura) não apaga a versão assinada: o histórico é append-only.
 *
 * Dados 100% sintéticos (seed `pgr-seed`). Gotenberg e Storage mockados; template e motor reais.
 */
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));

const htmlToPdf = jest.fn();
const docxToPdf = jest.fn();
jest.mock("@/shared/integrations/pdf/gotenberg", () => ({
  htmlToPdf: (...a: unknown[]) => htmlToPdf(...a),
  docxToPdf: (...a: unknown[]) => docxToPdf(...a),
}));
jest.mock("@/shared/integrations/storage/company-logo-storage", () => ({
  downloadCompanyLogo: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/shared/integrations/storage/documents-storage", () => ({
  slugifyFileName: (name: string) => name.toLowerCase().replace(/[^a-z0-9.]+/g, "-"),
}));

import type postgres from "postgres";
import PizZip from "pizzip";

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { addGesToPgr } from "@/shared/db/repositories/pgr-ges";
import { createRequest, signManually } from "@/shared/db/repositories/signature-requests";
import {
  getRiskMethodologyView,
  upsertRiskMethodology,
} from "@/shared/db/repositories/risk-methodology";
import { runAsActor } from "@/shared/db/session-actor";
import { defaultRiskMethodology } from "@/shared/domains/pgr/methodology-presets";
import { extractDocxText } from "@/shared/integrations/docx/template-engine";
import { publishPgrAction } from "@/shared/server/actions/pgr/pgr";
import { updateRiskAction } from "@/shared/server/actions/pgr/risks";
import { generatePgrDocx } from "@/shared/server/platform/pgr-docx-core";
import { generatePgrPdf } from "@/shared/server/platform/pgr-pdf-core";

import { adminClient, appRuntimeClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS, seedPgrBase } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
const GES_A2 = "11111111-1111-1111-1111-1111111111f1";
const FAKE_PDF = Buffer.from("%PDF-1.4 sintetico");

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Texto do DOCX sem as quebras de espaço não separável (comparação estável). */
const docxText = (file: Buffer) => extractDocxText(file).replace(/\u00A0/g, " ");

/** Partes do DOCX por nome (`word/header1.xml`, `word/footer1.xml`…) já sem as tags XML. */
function docxParts(file: Buffer): Map<string, string> {
  const zip = new PizZip(file);
  return new Map(
    Object.keys(zip.files)
      .filter((name) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(name))
      .map((name) => [name, (zip.file(name)?.asText() ?? "").replace(/<[^>]+>/g, "")]),
  );
}

(shouldRun ? describe : describe.skip)("PGR assinado ou publicado é imutável", () => {
  let admin: ReturnType<typeof postgres>;
  let app: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    app = appRuntimeClient();
    await applyMigrations(admin);
  });
  afterAll(async () => {
    await app.end({ timeout: 5 });
    await admin.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    await admin.unsafe(`
      update public.pgr set responsible = 'Eng. Sintético', issued_at = '2026-10-01',
        valid_until = '2028-09-30' where id = '${PGR_IDS.pgrA}';
      update public.ges set process_description = 'Concretagem sintética'
        where id = '${PGR_IDS.gesA}';
      insert into public.ges (id, org_id, company_id, work_unit_id, name) values
        ('${GES_A2}','org_a','${PGR_IDS.companyA}','${PGR_IDS.workUnitA}','GES A2');
    `);
    htmlToPdf.mockReset().mockResolvedValue(FAKE_PDF);
    docxToPdf.mockReset().mockResolvedValue(FAKE_PDF);
    mockedGate.mockReset();
    mockedGate.mockResolvedValue({
      userId: "u",
      tenantId: "org_a",
      plan: "pro",
      role: "owner",
    });
  });

  let requestSeq = 0;
  const requestSignature = async () => {
    requestSeq += 1;
    const { id } = await createRequest("org_a", {
      targetType: "pgr",
      targetId: PGR_IDS.pgrA,
      tokenHash: `hash-sintetico-imutavel-${requestSeq}`,
      payload: {},
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    return id;
  };
  const sign = async (requestId?: string) => {
    const signed = await signManually("org_a", {
      requestId: requestId ?? (await requestSignature()),
      signerName: "Assinante Fictício",
    });
    expect(signed).toBe(true);
  };

  const riskInput = (description: string) => ({
    gesId: PGR_IDS.gesA,
    agentType: "physical" as const,
    description,
  });

  /** Escrita direta como `app_runtime` (sem passar pelo servidor): só o banco decide. */
  const asRuntime = (statement: string) =>
    app.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_a', true)`;
      await tx.unsafe(statement);
    });

  describe("edição depois de emitido", () => {
    it("PGR em rascunho continua editável (o risco muda)", async () => {
      const result = await updateRiskAction(PGR_IDS.riskA, riskInput("Ruído revisado"));
      expect(result.ok).toBe(true);
    });

    it("risco de GES de PGR assinado não muda pelo servidor: VALIDATION com mensagem clara", async () => {
      await sign();

      const result = await updateRiskAction(PGR_IDS.riskA, riskInput("Ruído alterado"));

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe("VALIDATION");
      expect(result.error.message).toMatch(/assinado ou publicado/i);
      expect(result.error.message).toMatch(/nova versão do GES/i);
      const [row] = await admin<{ description: string }[]>`
        select description from public.risks where id = ${PGR_IDS.riskA}`;
      expect(row.description).toBe("Ruído contínuo");
    });

    it("PGR publicado também recusa risco novo no GES", async () => {
      await sign();
      expect((await publishPgrAction(PGR_IDS.pgrA)).ok).toBe(true);

      const result = await updateRiskAction(
        PGR_IDS.riskA,
        riskInput("Depois de publicado"),
      );

      expect(!result.ok && result.error.code).toBe("VALIDATION");
    });

    it.each([
      [
        "risco (update)",
        `update public.risks set description = 'x' where id = '${PGR_IDS.riskA}'`,
      ],
      [
        "risco (insert)",
        `insert into public.risks (org_id, ges_id, agent_type, description)
           values ('org_a','${PGR_IDS.gesA}','chemical','Poeira nova')`,
      ],
      [
        "avaliação (insert)",
        `insert into public.risk_assessments (org_id, risk_id, criterion, probability, severity, risk_level)
           values ('org_a','${PGR_IDS.riskA}','qualitative',2,2,4)`,
      ],
      [
        "avaliação (update)",
        `update public.risk_assessments set probability = 1, risk_level = 3 where id = '${PGR_IDS.riskAssessmentA}'`,
      ],
      [
        "avaliação (delete)",
        `delete from public.risk_assessments where id = '${PGR_IDS.riskAssessmentA}'`,
      ],
      [
        "medida (insert)",
        `insert into public.control_measures (org_id, risk_id, control_level, applicable)
           values ('org_a','${PGR_IDS.riskA}','ppe',true)`,
      ],
      [
        "medida (update)",
        `update public.control_measures set applicable = true where id = '${PGR_IDS.controlMeasureA}'`,
      ],
      [
        "medida (delete)",
        `delete from public.control_measures where id = '${PGR_IDS.controlMeasureA}'`,
      ],
      [
        "NR-17 (insert)",
        `insert into public.ergonomic_evaluations (org_id, risk_id) values ('org_a','${PGR_IDS.riskA}')`,
      ],
      [
        "vínculo de GES (insert)",
        `insert into public.pgr_ges (org_id, pgr_id, ges_id) values ('org_a','${PGR_IDS.pgrA}','${GES_A2}')`,
      ],
      [
        "vínculo de GES (delete)",
        `delete from public.pgr_ges where id = '${PGR_IDS.pgrGesA}'`,
      ],
      [
        "dados do PGR (update)",
        `update public.pgr set responsible = 'Outro' where id = '${PGR_IDS.pgrA}'`,
      ],
      [
        "textos do PGR (insert)",
        `insert into public.pgr_docx_text_versions (org_id, pgr_id, overrides, texts_sha256, reason, created_by)
           values ('org_a','${PGR_IDS.pgrA}','{}'::jsonb,repeat('a', 64),'Ajuste sintético','u')`,
      ],
    ])("backstop no banco: %s em PGR assinado é recusado", async (_label, statement) => {
      await sign();
      await expect(asRuntime(statement)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "pgr_issued_content_lock",
      });
    });

    it("o banco não trava o rascunho (mesma escrita passa sem assinatura)", async () => {
      await expect(
        asRuntime(
          `update public.risks set description = 'Rascunho' where id = '${PGR_IDS.riskA}'`,
        ),
      ).resolves.toBeUndefined();
    });

    it("vincular GES a PGR assinado pelo repositório (sem a checagem da action) é recusado", async () => {
      await sign();
      await expect(addGesToPgr("org_a", PGR_IDS.pgrA, GES_A2)).rejects.toMatchObject({
        cause: expect.objectContaining({ code: "23514" }),
      });
    });
  });

  describe("documento do PGR emitido", () => {
    const changeLiveData = () =>
      admin.unsafe(`
        update public.companies set razao_social = 'Empresa Renomeada Ltda'
          where id = '${PGR_IDS.companyA}';
        update public.ges_job_roles set worker_count = 9 where id = '${PGR_IDS.gesJobRoleA}';
        update public.ges set process_description = 'Processo alterado depois'
          where id = '${PGR_IDS.gesA}';
      `);

    it("DOCX de PGR assinado sai da versão congelada: igual antes e depois de mudar o cadastro", async () => {
      await sign();
      const before = await generatePgrDocx("org_a", PGR_IDS.pgrA);

      await changeLiveData();
      const after = await generatePgrDocx("org_a", PGR_IDS.pgrA);

      expect(after.provenance.snapshotSha256).toBe(before.provenance.snapshotSha256);
      expect(docxText(after.file)).toBe(docxText(before.file));
      expect(docxText(after.file)).toContain("Concretagem sintética");
      expect(docxText(after.file)).not.toContain("EMPRESA RENOMEADA");
      expect(docxText(after.file)).not.toContain("Processo alterado depois");
    });

    it("faixas da metodologia ficam na versão congelada: mudar a metodologia depois não muda o DOCX", async () => {
      await sign();
      const before = await generatePgrDocx("org_a", PGR_IDS.pgrA);

      const base = defaultRiskMethodology();
      const shifted = base.classificationBands.map((band, index, all) =>
        index === 0 && all.length > 1 && band.maxLevel + 1 < all[1].maxLevel
          ? { ...band, maxLevel: band.maxLevel + 1 }
          : band,
      );
      expect(shifted).not.toEqual(base.classificationBands);
      await upsertRiskMethodology("org_a", { ...base, classificationBands: shifted });
      expect((await getRiskMethodologyView("org_a")).classificationBands).toEqual(
        shifted,
      );

      const after = await generatePgrDocx("org_a", PGR_IDS.pgrA);
      expect(after.provenance.snapshotSha256).toBe(before.provenance.snapshotSha256);
      expect(docxText(after.file)).toBe(docxText(before.file));
    });

    it("PDF HTML de PGR publicado também sai da versão congelada", async () => {
      await sign();
      expect((await publishPgrAction(PGR_IDS.pgrA)).ok).toBe(true);
      await generatePgrPdf("org_a", PGR_IDS.pgrA);
      const before = String(htmlToPdf.mock.calls.at(-1)?.[0]);

      await changeLiveData();
      await generatePgrPdf("org_a", PGR_IDS.pgrA);
      const after = String(htmlToPdf.mock.calls.at(-1)?.[0]);

      expect(after).toContain("A Ltda");
      expect(after).not.toContain("Empresa Renomeada Ltda");
      expect(after).not.toContain("Processo alterado depois");
      expect(after).toBe(before);
    });

    it("prévia de PGR em rascunho continua com os dados atuais", async () => {
      await changeLiveData();
      const preview = await generatePgrDocx("org_a", PGR_IDS.pgrA);
      expect(docxText(preview.file)).toContain("EMPRESA RENOMEADA");
      expect(docxText(preview.file)).toContain("Processo alterado depois");
    });

    it("expostos por função do PGR assinado não mudam com o quadro atual (P2-F)", async () => {
      await sign();
      const before = docxText((await generatePgrDocx("org_a", PGR_IDS.pgrA)).file);

      await admin`update public.ges_job_roles set worker_count = 9 where id = ${PGR_IDS.gesJobRoleA}`;
      const after = docxText((await generatePgrDocx("org_a", PGR_IDS.pgrA)).file);

      expect(after).toBe(before);
    });

    it("reabrir e assinar de novo cria a versão 2 sem alterar a versão 1 (histórico)", async () => {
      await sign();
      await requestSignature(); // nova solicitação: reabre para revisão
      const edited = await updateRiskAction(
        PGR_IDS.riskA,
        riskInput("Ruído da revisão 2"),
      );
      expect(edited.ok).toBe(true);
      await sign();

      const versions = await admin<
        { version_number: number; reason: string; snapshot_json: string }[]
      >`select version_number, reason, snapshot_json from public.pgr_frozen_versions
          where pgr_id = ${PGR_IDS.pgrA} order by version_number`;
      expect(versions.map((v) => [v.version_number, v.reason])).toEqual([
        [1, "signed"],
        [2, "signed"],
      ]);
      expect(versions[0].snapshot_json).toContain("Ruído contínuo");
      expect(versions[0].snapshot_json).not.toContain("Ruído da revisão 2");
      expect(versions[1].snapshot_json).toContain("Ruído da revisão 2");
      const current = docxText((await generatePgrDocx("org_a", PGR_IDS.pgrA)).file);
      expect(current).toContain("Ruído da revisão 2");
    });

    it("a versão congelada é append-only para o app_runtime", async () => {
      await sign();
      await expect(
        asRuntime(`update public.pgr_frozen_versions set reason = 'signed'`),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        asRuntime(`delete from public.pgr_frozen_versions`),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("PGR emitido antes do congelamento ganha versão registrada, com aviso no documento", async () => {
      await admin`update public.pgr set published_at = now() where id = ${PGR_IDS.pgrA}`;

      const first = await generatePgrDocx("org_a", PGR_IDS.pgrA);
      await changeLiveData();
      const second = await generatePgrDocx("org_a", PGR_IDS.pgrA);

      expect(docxText(first.file)).toMatch(/antes do congelamento autom[aá]tico/);
      expect(docxText(second.file)).toBe(docxText(first.file));
      const versions = await admin<{ reason: string }[]>`
        select reason from public.pgr_frozen_versions where pgr_id = ${PGR_IDS.pgrA}`;
      expect(versions).toEqual([{ reason: "backfill" }]);
    });

    it("prévia marca todas as páginas (capa, cabeçalho e rodapé); versão assinada não", async () => {
      const preview = docxParts((await generatePgrDocx("org_a", PGR_IDS.pgrA)).file);
      const headers = [...preview].filter(([name]) => /header/.test(name));
      const footers = [...preview].filter(([name]) => /footer/.test(name));
      expect(headers.length).toBeGreaterThan(0);
      expect(footers.length).toBeGreaterThan(0);
      for (const [, xml] of [...headers, ...footers]) expect(xml).toMatch(/PRÉVIA/);
      expect(preview.get("word/document.xml")).toMatch(/PRÉVIA/);

      await sign();
      const signed = docxText((await generatePgrDocx("org_a", PGR_IDS.pgrA)).file);
      expect(signed).not.toMatch(/PRÉVIA/);
    });

    it("PDF HTML da prévia leva a marca em todas as páginas", async () => {
      await generatePgrPdf("org_a", PGR_IDS.pgrA);
      const html = String(htmlToPdf.mock.calls.at(-1)?.[0]);
      expect(html).toMatch(/class="preview-watermark"/);
      expect(html).toMatch(/position: fixed/);
    });
  });

  describe("escopo do ator na emissão", () => {
    const WU_A2 = "11111111-1111-1111-1111-1111111111a2";
    const GES_OTHER_UNIT = "11111111-1111-1111-1111-1111111111f2";
    beforeEach(async () => {
      await admin.unsafe(`
        insert into public.users (id, email) values ('escopo','escopo@example.test');
        insert into public.org_memberships (org_id, user_id, role)
          values ('org_a','escopo','collaborator');
        insert into public.member_access_scopes
          (org_id, user_id, company_id, work_unit_id, area, granted_by)
          values ('org_a','escopo','${PGR_IDS.companyA}','${PGR_IDS.workUnitA}','safety','escopo');
        insert into public.work_units (id, org_id, company_id, name, description)
          values ('${WU_A2}','org_a','${PGR_IDS.companyA}','WU A2','desc');
        insert into public.ges (id, org_id, company_id, work_unit_id, name)
          values ('${GES_OTHER_UNIT}','org_a','${PGR_IDS.companyA}','${WU_A2}','GES de outra unidade');
        insert into public.pgr_ges (org_id, pgr_id, ges_id)
          values ('org_a','${PGR_IDS.pgrA}','${GES_OTHER_UNIT}');
      `);
    });

    it("ator que não vê todos os GES do PGR não assina: a versão sairia incompleta", async () => {
      const requestId = await requestSignature();
      await expect(
        runAsActor("escopo", () =>
          signManually("org_a", { requestId, signerName: "Assinante Fictício" }),
        ),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      const versions = await admin`
        select 1 from public.pgr_frozen_versions where pgr_id = ${PGR_IDS.pgrA}`;
      expect(versions).toHaveLength(0);

      await sign(requestId);
      const [frozen] = await admin<{ snapshot_json: string }[]>`
        select snapshot_json from public.pgr_frozen_versions where pgr_id = ${PGR_IDS.pgrA}`;
      expect(frozen?.snapshot_json).toContain("GES de outra unidade");
    });

    it("ator com escopo parcial não reabre o PGR emitido (os expostos congelados ficariam pela metade)", async () => {
      await sign();
      await expect(runAsActor("escopo", () => requestSignature())).rejects.toMatchObject({
        code: "VALIDATION",
      });
    });
  });

  describe("corrida entre escrita e assinatura", () => {
    it("escrita em andamento segura a assinatura, que congela a versão já com a escrita", async () => {
      const requestId = await requestSignature();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let written!: () => void;
      const wrote = new Promise<void>((resolve) => (written = resolve));
      const editing = app.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        await tx`update public.risks set description = 'Ruído da corrida' where id = ${PGR_IDS.riskA}`;
        written();
        await gate;
      });
      await wrote;

      const signing = signManually("org_a", {
        requestId,
        signerName: "Assinante Fictício",
      });
      const state = await Promise.race([
        signing.then(() => "signed"),
        sleep(600).then(() => "waiting"),
      ]);
      expect(state).toBe("waiting");

      release();
      await editing;
      expect(await signing).toBe(true);
      const [version] = await admin<{ snapshot_json: string }[]>`
        select snapshot_json from public.pgr_frozen_versions where pgr_id = ${PGR_IDS.pgrA}`;
      expect(version.snapshot_json).toContain("Ruído da corrida");
    });

    it("assinatura em andamento segura a escrita, que depois é recusada", async () => {
      const requestId = await requestSignature();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const holding = new Promise<void>((resolve) => (locked = resolve));
      // Simula a transação da assinatura: marca a solicitação e segura a linha do PGR.
      const capture = app.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        await tx`update public.signature_requests set status = 'signed', used_at = now()
                  where id = ${requestId}`;
        await tx`select id from public.pgr where id = ${PGR_IDS.pgrA} for update`;
        locked();
        await gate;
      });
      await holding;

      const editing = updateRiskAction(PGR_IDS.riskA, riskInput("Escrita concorrente"));
      const state = await Promise.race([
        editing.then(() => "done"),
        sleep(600).then(() => "waiting"),
      ]);
      expect(state).toBe("waiting");

      release();
      await capture;
      const result = await editing;
      expect(!result.ok && result.error.code).toBe("VALIDATION");
      const [row] = await admin<{ description: string }[]>`
        select description from public.risks where id = ${PGR_IDS.riskA}`;
      expect(row.description).toBe("Ruído contínuo");
    });

    it("exclusão do inventário segurando o PGR e a assinatura: a assinatura trava o PGR antes do pedido (sem deadlock)", async () => {
      const requestId = await requestSignature();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let holdingPgr!: () => void;
      const heldPgr = new Promise<void>((resolve) => (holdingPgr = resolve));
      let pedido!: (value: string) => void;
      const pedidoLido = new Promise<string>((resolve) => (pedido = resolve));
      // Mesma ordem da trava da exclusão do inventário (0138): PGR em FOR SHARE e, depois, os
      // pedidos de assinatura do PGR em FOR SHARE.
      const guard = app.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        await tx`select id from public.pgr where id = ${PGR_IDS.pgrA} for share`;
        holdingPgr();
        await gate;
        await tx`set local lock_timeout = '3s'`;
        try {
          await tx`select id from public.signature_requests
                    where target_type = 'pgr' and target_id = ${PGR_IDS.pgrA} for share`;
          pedido("lido");
        } catch (error) {
          pedido(`erro ${(error as { code?: string }).code ?? "?"}`);
        }
      });
      await heldPgr;

      const signing = signManually("org_a", {
        requestId,
        signerName: "Assinante Fictício",
      });
      const state = await Promise.race([
        signing.then(() => "signed"),
        sleep(600).then(() => "waiting"),
      ]);
      expect(state).toBe("waiting");

      // A assinatura espera no PGR sem ter travado o pedido: a exclusão lê o pedido sem esperar.
      release();
      expect(await pedidoLido).toBe("lido");
      await guard;
      expect(await signing).toBe(true);
    });
  });
});
