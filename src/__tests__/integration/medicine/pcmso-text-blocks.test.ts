/**
 * Texto-base do PCMSO (NOB-109) contra Postgres efêmero: blocos editáveis versionados só pelo
 * coordenador em vigor (médico verificado). Owner, equipe, psicólogo e médico não coordenador
 * recusam no app e na RLS; só inclusão; histórico ordenado; adoção expressa do padrão; aviso na
 * conferência; prévia v4 com os blocos; REST, isolamento e perfil cliente. Dados fictícios.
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
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import type { PcmsoContent } from "@/shared/domains/medicine/pcmso-composition";
import {
  getPcmsoTextBlock,
  pcmsoTextSha256,
  PCMSO_EDITABLE_TEXT_BLOCK_KEYS,
  PCMSO_TEXT_TEMPLATE_VERSION,
} from "@/shared/domains/medicine/pcmso-text-template";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import { linkByInvitation as link } from "../_helpers/professional-link";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import {
  defineTextBlock,
  listTextBlocks,
  textBlockHistory,
} from "@/shared/server/medicine/pcmso-text-blocks-core";
import { getPcmsoReadiness } from "@/shared/server/medicine/pcmso-readiness-core";
import {
  generateDocument,
  getDocument,
} from "@/shared/server/medicine/pcmso-document-core";
import { definePcmsoTextBlockAction } from "@/shared/server/actions/medicine/pcmso-text-blocks";
import {
  GET as LIST,
  POST as DEFINE,
} from "@/app/api/v1/companies/[id]/pcmso-text-blocks/route";
import { GET as HISTORY } from "@/app/api/v1/companies/[id]/pcmso-text-blocks/[key]/route";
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
const otherDoctor: TenantContext = { ...owner, userId: "doctor2", role: "collaborator" };
const psychologist: TenantContext = { ...owner, userId: "psy", role: "collaborator" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const MEDICO = "aaaaaaaa-0000-4000-8000-000000000a01";
const OTHER_MEDICO = "aaaaaaaa-0000-4000-8000-000000000a02";
const PSYCHOLOGIST = "aaaaaaaa-0000-4000-8000-000000000a03";
const BLOCK = { key: "methodology", body: "Metodologia fictícia da coordenadora." };

const req = (ctx: TenantContext, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/companies", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });

(enabled ? describe : describe.skip)("pcmso text blocks (NOB-109)", () => {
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
    await seedPgrBase(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('doctor2','d2@example.test'),('psy','p@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator'),('org_a','doctor2','collaborator'),('org_a','psy','collaborator'),('org_b','owner-b','owner')`;
    await admin`update companies set cnae='4120-4', main_activity='Construção de edifícios', risk_grade=3 where id=${I.companyA}`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status) values
      (${MEDICO}, 'org_a', 'Dra. Coordenadora Fictícia', '64001', 'physician', 'MA', '965', 'internal', 'active'),
      (${OTHER_MEDICO}, 'org_a', 'Dr. Outro Médico Fictício', '64002', 'physician', 'MA', null, 'external', 'active'),
      (${PSYCHOLOGIST}, 'org_a', 'Psicóloga Fictícia', '64003', 'psychologist', 'MA', null, 'external', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${MEDICO}, '2026-01-01', 'owner')`;
    await link(owner, MEDICO, { userId: "doctor", reason: "Coordenadora fictícia." });
    await link(owner, OTHER_MEDICO, {
      userId: "doctor2",
      reason: "Outro médico fictício.",
    });
    await link(owner, PSYCHOLOGIST, { userId: "psy", reason: "Psicóloga fictícia." });
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  const asActor = (
    actor: string,
    fn: (tx: postgres.TransactionSql) => Promise<unknown>,
  ) =>
    runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', ${actor}, true)`;
      return fn(tx);
    });
  const forge = (actor: string, medicoId: string, version = 9) =>
    asActor(
      actor,
      (tx) =>
        tx`insert into pcmso_text_blocks (org_id, company_id, block_key, version, body, template_version, authored_by_medico_id, authored_by_user)
          values ('org_a', ${I.companyA}, 'methodology', ${version}, 'Texto forjado.', ${PCMSO_TEXT_TEMPLATE_VERSION}, ${medicoId}, ${actor})`,
    );

  it("coordenadora registra versões; histórico do mais recente ao mais antigo; adoção do padrão", async () => {
    const before = await listTextBlocks(staff, I.companyA);
    expect(before.canEdit).toBe(false);
    expect(before.blocks.find((b) => b.key === "methodology")).toMatchObject({
      source: "default",
      body: getPcmsoTextBlock("methodology")!.defaultBody,
    });
    expect((await listTextBlocks(doctor, I.companyA)).canEdit).toBe(true);

    const v1 = await defineTextBlock(doctor, I.companyA, BLOCK);
    expect(v1).toMatchObject({
      version: 1,
      blockKey: "methodology",
      authoredByMedicoId: MEDICO,
      authoredByUser: "doctor",
      revertedToDefault: false,
      templateVersion: PCMSO_TEXT_TEMPLATE_VERSION,
    });
    await defineTextBlock(doctor, I.companyA, {
      ...BLOCK,
      body: "Segunda versão fictícia.",
    });
    const v3 = await definePcmsoTextBlockAction(I.companyA, {
      key: "methodology",
      revertToDefault: true,
    });
    // A Server Action usa o contexto da sessão (equipe): recusada.
    expect(!v3.ok && v3.error.code).toBe("FORBIDDEN");
    await defineTextBlock(doctor, I.companyA, {
      key: "methodology",
      revertToDefault: true,
    });
    const history = await textBlockHistory(staff, I.companyA, "methodology");
    expect(history.versions.map((v) => [v.version, v.revertedToDefault])).toEqual([
      [3, true],
      [2, false],
      [1, false],
    ]);
    expect(history.versions[1]).toMatchObject({
      body: "Segunda versão fictícia.",
      authorName: "Dra. Coordenadora Fictícia",
    });
    expect(history.defaultBody).toBe(getPcmsoTextBlock("methodology")!.defaultBody);
    // A adoção grava o texto padrão adotado e o SHA-256 dele.
    const methodologyDefault = getPcmsoTextBlock("methodology")!.defaultBody;
    const [adopted] =
      await admin`select body, adopted_default_sha256 from pcmso_text_blocks where version = 3`;
    expect(adopted).toEqual({
      body: methodologyDefault,
      adopted_default_sha256: pcmsoTextSha256(methodologyDefault),
    });
    const after = await listTextBlocks(staff, I.companyA);
    expect(after.blocks.find((b) => b.key === "methodology")).toMatchObject({
      source: "default_adopted",
      version: 3,
    });
    // Validação (antes da autorização): bloco fixo, texto vazio.
    for (const bad of [
      { key: "objective", body: "x" },
      { key: "methodology", body: "  " },
    ]) {
      const denied = await definePcmsoTextBlockAction(I.companyA, bad);
      expect(!denied.ok && denied.error.code).toBe("VALIDATION");
    }
  });

  it("owner, equipe, psicóloga e médico não coordenador recusam (app e RLS); só inclusão", async () => {
    for (const ctx of [owner, staff, psychologist, otherDoctor])
      await expect(defineTextBlock(ctx, I.companyA, BLOCK)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    for (const [actor, medico] of [
      ["staff", MEDICO],
      ["owner", MEDICO],
      ["psy", PSYCHOLOGIST],
      ["psy", MEDICO],
      ["doctor2", OTHER_MEDICO],
      ["doctor2", MEDICO],
    ] as const)
      await expect(forge(actor, medico)).rejects.toMatchObject({ code: "42501" });
    // Autoria em nome de outro usuário também é recusada.
    await expect(
      asActor(
        "doctor",
        (tx) =>
          tx`insert into pcmso_text_blocks (org_id, company_id, block_key, version, body, template_version, authored_by_medico_id, authored_by_user)
            values ('org_a', ${I.companyA}, 'methodology', 8, 'x', 't', ${MEDICO}, 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // A coordenadora insere pela RLS; ninguém altera nem apaga.
    await forge("doctor", MEDICO, 1);
    const [row] = await admin`select id from pcmso_text_blocks`;
    await expect(
      asActor(
        "doctor",
        (tx) => tx`update pcmso_text_blocks set body='z' where id=${row.id}`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asActor("doctor", (tx) => tx`delete from pcmso_text_blocks where id=${row.id}`),
    ).rejects.toMatchObject({ code: "42501" });
    // CHECK: adoção exige o SHA-256 do padrão adotado; texto próprio não leva SHA; sem texto vazio.
    const sha = pcmsoTextSha256("x");
    for (const [body, reverted, hash] of [
      ["x", true, null],
      ["x", true, "nao-hex"],
      ["x", false, sha],
      ["   ", false, null],
    ] as const)
      await expect(
        asActor(
          "doctor",
          (tx) =>
            tx`insert into pcmso_text_blocks (org_id, company_id, block_key, version, body, reverted_to_default, adopted_default_sha256, template_version, authored_by_medico_id, authored_by_user)
              values ('org_a', ${I.companyA}, 'methodology', 2, ${body}, ${reverted}, ${hash}, 't', ${MEDICO}, 'doctor')`,
        ),
      ).rejects.toMatchObject({ code: "23514" });
    // Designação encerrada: a ex-coordenadora perde o poder.
    await admin`update pcmso_coordinator_assignments set ends_on='2026-06-30', end_reason='Encerramento fictício.' where medico_id=${MEDICO}`;
    await expect(defineTextBlock(doctor, I.companyA, BLOCK)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect((await listTextBlocks(doctor, I.companyA)).canEdit).toBe(false);
  });

  it("inclusões concorrentes do mesmo bloco viram versões N e N+1, sem erro nem duplicata", async () => {
    await defineTextBlock(doctor, I.companyA, BLOCK);
    const results = await Promise.all([
      defineTextBlock(doctor, I.companyA, { ...BLOCK, body: "Concorrente A fictício." }),
      defineTextBlock(doctor, I.companyA, { ...BLOCK, body: "Concorrente B fictício." }),
    ]);
    expect(results.map((r) => r.version).sort()).toEqual([2, 3]);
    const rows =
      await admin`select version from pcmso_text_blocks where block_key = 'methodology' order by version`;
    expect(rows.map((r) => r.version)).toEqual([1, 2, 3]);
  });

  it("modelo atualizado desde a adoção: mantém o texto adotado e a conferência volta a avisar", async () => {
    const oldDefault = "Texto padrão antigo fictício do modelo para primeiros socorros.";
    await asActor(
      "doctor",
      (tx) =>
        tx`insert into pcmso_text_blocks (org_id, company_id, block_key, version, body, reverted_to_default, adopted_default_sha256, template_version, authored_by_medico_id, authored_by_user)
          values ('org_a', ${I.companyA}, 'first_aid', 1, ${oldDefault}, true, ${pcmsoTextSha256(oldDefault)}, 'pcmso-texto-2026.12-1', ${MEDICO}, 'doctor')`,
    );
    const block = (await listTextBlocks(staff, I.companyA)).blocks.find(
      (b) => b.key === "first_aid",
    );
    expect(block).toMatchObject({
      source: "default_adopted_outdated",
      body: oldDefault,
      version: 1,
    });
    const warning = (await getPcmsoReadiness(staff, I.companyA)).items.find(
      (i) => i.code === "pcmso_text_defaults",
    );
    expect(warning?.message).toMatch(
      /modelo atualizado desde a adoção.*Primeiros socorros/,
    );
    // Nova adoção grava o padrão atual: o aviso da adoção some.
    await defineTextBlock(doctor, I.companyA, {
      key: "first_aid",
      revertToDefault: true,
    });
    expect(
      (await listTextBlocks(staff, I.companyA)).blocks.find((b) => b.key === "first_aid"),
    ).toMatchObject({
      source: "default_adopted",
      body: getPcmsoTextBlock("first_aid")!.defaultBody,
      version: 2,
    });
    expect(
      (await getPcmsoReadiness(staff, I.companyA)).items.find(
        (i) => i.code === "pcmso_text_defaults",
      )?.message,
    ).not.toMatch(/adoção/);
  });

  it("conferência avisa blocos no padrão; prévia v4 traz os blocos com autoria e versão", async () => {
    const warning = async () =>
      (await getPcmsoReadiness(staff, I.companyA)).items.find(
        (i) => i.code === "pcmso_text_defaults",
      );
    expect(await warning()).toMatchObject({
      severity: "warning",
      message: expect.stringContaining(
        `${PCMSO_EDITABLE_TEXT_BLOCK_KEYS.length} texto(s)`,
      ),
      href: `/companies/${I.companyA}/pcmso-text`,
    });
    for (const key of PCMSO_EDITABLE_TEXT_BLOCK_KEYS)
      await defineTextBlock(
        doctor,
        I.companyA,
        key === "first_aid"
          ? { key, revertToDefault: true }
          : { key, body: `Texto fictício de ${key}.` },
      );
    expect(await warning()).toBeUndefined();

    await admin`update risks set noxious_agent_code='02.01.001', possible_injuries='Perda auditiva induzida por ruído' where id=${I.riskA}`;
    const source = await registerMedicalRiskSource(owner, I.companyA, {
      kind: "internal",
      pgrId: I.pgrA,
    });
    await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
    const plan = await createDraft(staff, I.companyA);
    const [item] = (await getPlan(staff, plan.id)).items;
    await decideItem(doctor, plan.id, item.id, {
      decision: "kept",
      periodicity: "Anual",
    });
    await approve(doctor, plan.id, { note: "Aprovação fictícia." });
    const created = await generateDocument(staff, I.companyA, {
      cycleStart: "2026-11-01",
    });
    const content = (await getDocument(staff, created.id)).content as PcmsoContent;
    // Texto-base entrou na v4; a v5 (plano por tipo e cronograma, P2), a v6 (campanhas de saúde,
    // NOB-108) e a v7 (PCMSO definitivo, com blocos novos) mantêm os blocos.
    expect(content.schemaVersion).toBe(7);
    expect(content.textTemplate.version).toBe(PCMSO_TEXT_TEMPLATE_VERSION);
    expect(
      content.textTemplate.blocks.find((b) => b.key === "methodology"),
    ).toMatchObject({
      source: "edited",
      body: "Texto fictício de methodology.",
      version: 1,
      authorName: "Dra. Coordenadora Fictícia",
    });
    expect(content.textTemplate.blocks.find((b) => b.key === "first_aid")).toMatchObject({
      source: "default_adopted",
    });
    expect(content.textTemplate.blocks.find((b) => b.key === "objective")).toMatchObject({
      source: "fixed",
    });
    // Aviso não impede a prévia nem entra como seção pendente.
    // Clínicas (questionário P2) e campanhas de saúde (NOB-108) têm cadastro: nada pendente.
    expect(content.pendingSections).toEqual([]);
  });

  it("REST: listar, histórico, incluir (201), papéis, isolamento e módulo", async () => {
    const company = { params: Promise.resolve({ id: I.companyA }) };
    expect((await DEFINE(req(staff, "POST", BLOCK), company)).status).toBe(403);
    expect((await DEFINE(req(psychologist, "POST", BLOCK), company)).status).toBe(403);
    const created = await DEFINE(req(doctor, "POST", BLOCK), company);
    expect(created.status).toBe(201);
    expect(
      (await DEFINE(req(doctor, "POST", { key: "objective", body: "x" }), company))
        .status,
    ).toBe(422);
    const list = await LIST(req(staff), company);
    expect(list.status).toBe(200);
    expect((await list.json()).blocks.length).toBeGreaterThan(6);
    const history = (key: string, ctx = staff) =>
      HISTORY(req(ctx), { params: Promise.resolve({ id: I.companyA, key }) });
    expect((await history("methodology")).status).toBe(200);
    expect((await history("objective")).status).toBe(422);
    expect((await LIST(req({ ...owner, role: "client" }), company)).status).toBe(403);
    expect((await LIST(req(ownerB), company)).status).toBe(404);
    expect((await history("methodology", ownerB)).status).toBe(404);
    await expect(listTextBlocks(ownerB, I.companyA)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    // Outro tenant não lê as versões nem por SQL direto.
    const rows = await runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_b', true)`;
      return tx`select id from pcmso_text_blocks`;
    });
    expect(rows).toHaveLength(0);
    await admin`update company_modules set enabled=false where company_id=${I.companyA} and module='medicine'`;
    await expect(listTextBlocks(staff, I.companyA)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
