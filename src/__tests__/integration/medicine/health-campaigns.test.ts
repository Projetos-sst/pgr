/**
 * Campanhas de saúde da empresa (NOB-108; resposta do médico, P5) contra Postgres efêmero: CRUD
 * pela Server Action e pelo REST, histórico só inclusão, sugestão do catálogo idempotente por
 * (empresa, código, ano), realizada sem registro → 422 (app e CHECK), exclusão só de planejada (app
 * e RLS), autoria do ator da sessão, isolamento entre tenants (404), perfil cliente (403), Medicina
 * desligada (invisível) e integração com o PCMSO: aviso na conferência, seção v6 na prévia e no
 * PDF, prévia v5 arquivada renderizada sem a seção. Dados fictícios.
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
import { ForbiddenError } from "@/shared/auth/errors";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { HEALTH_CAMPAIGN_CATALOG_VERSION } from "@/shared/domains/medicine/health-campaign-catalog";
import {
  pcmsoContentHash,
  type PcmsoContent,
} from "@/shared/domains/medicine/pcmso-composition";
import { htmlToPdf } from "@/shared/integrations/pdf/gotenberg";
import {
  approve,
  createDraft,
  decideItem,
  getPlan,
} from "@/shared/server/medicine/exam-plan-core";
import {
  createHealthCampaign,
  healthCampaignHistory,
  listHealthCampaigns,
  recordHealthCampaignExecution,
  updateHealthCampaign,
} from "@/shared/server/medicine/health-campaigns-core";
import {
  generateDocument,
  getDocument,
} from "@/shared/server/medicine/pcmso-document-core";
import {
  getPcmsoReadiness,
  getPcmsoReadinessOn,
} from "@/shared/server/medicine/pcmso-readiness-core";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  getPcmsoTextBlock,
  PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS,
  pcmsoTextSha256,
} from "@/shared/domains/medicine/pcmso-text-template";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import {
  createHealthCampaignAction,
  deleteHealthCampaignAction,
  getHealthCampaignAction,
  listHealthCampaignsAction,
  suggestHealthCampaignsAction,
} from "@/shared/server/actions/medicine/health-campaigns";
import {
  GET as LIST,
  POST as CREATE,
} from "@/app/api/v1/companies/[id]/health-campaigns/route";
import {
  DELETE as REMOVE,
  GET as SHOW,
  PUT as UPDATE,
} from "@/app/api/v1/companies/[id]/health-campaigns/[campaignId]/route";
import { PUT as EXECUTION } from "@/app/api/v1/companies/[id]/health-campaigns/[campaignId]/execution/route";
import { GET as HISTORY } from "@/app/api/v1/companies/[id]/health-campaigns/[campaignId]/history/route";
import { POST as SUGGEST } from "@/app/api/v1/companies/[id]/health-campaigns/suggestions/route";
import { GET as CATALOG } from "@/app/api/v1/health-campaign-catalog/route";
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
const MEDICO = "aaaaaaaa-0000-4000-8000-000000000a81";
const UNKNOWN = "00000000-0000-4000-8000-0000000000ff";
const COMPANY_C = "cccccccc-0000-4000-8000-000000000c08";

const CAMPAIGN = {
  theme: "Ginástica laboral (fictícia)",
  periodStart: "2027-03-01",
  periodEnd: "2027-03-31",
  targetAudience: "Setor de produção",
  responsibleName: "Técnica de segurança fictícia",
};

const req = (ctx: TenantContext, method = "GET", body?: unknown, query = "") =>
  new NextRequest(`http://localhost/api/v1/companies/x/health-campaigns${query}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const company = (id: string = I.companyA) => ({ params: Promise.resolve({ id }) });
const campaignParams = (campaignId: string, id: string = I.companyA) => ({
  params: Promise.resolve({ id, campaignId }),
});

(enabled ? describe : describe.skip)("campanhas de saúde da empresa (NOB-108)", () => {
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
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator'),('org_b','owner-b','owner')`;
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
  const sqlState = async (promise: Promise<unknown>) => {
    try {
      await promise;
      return "ok";
    } catch (error) {
      return (error as { code?: string }).code ?? "error";
    }
  };

  it("CRUD pela Server Action: cria planejada, altera, muda situação e registra a realização, com histórico", async () => {
    const created = await createHealthCampaignAction(I.companyA, CAMPAIGN);
    if (!created.ok) throw new Error(created.error.message);
    expect(created.data).toMatchObject({
      ...CAMPAIGN,
      status: "planned",
      referenceYear: 2027,
      catalogCode: null,
      catalogVersion: null,
      createdBy: "staff",
      updatedBy: "staff",
    });
    const id = created.data.id;
    expect((await getHealthCampaignAction(I.companyA, id)).ok).toBe(true);

    const updated = await updateHealthCampaign(owner, I.companyA, id, {
      ...CAMPAIGN,
      theme: "Ginástica laboral e alongamento (fictícia)",
      objective: "Reduzir queixas osteomusculares (fictício).",
    });
    expect(updated).toMatchObject({ updatedBy: "owner", status: "planned" });
    await updateHealthCampaign(staff, I.companyA, id, {
      ...CAMPAIGN,
      status: "in_progress",
    });
    const done = await recordHealthCampaignExecution(staff, I.companyA, id, {
      performedOn: "2026-11-20",
      executionRecord: "Sessões de 15 minutos em três turnos (fictício).",
      participantsCount: 42,
    });
    expect(done).toMatchObject({
      status: "done",
      performedOn: "2026-11-20",
      participantsCount: 42,
    });

    const history = await healthCampaignHistory(staff, I.companyA, id);
    expect(history.map((e) => [e.eventType, e.fromStatus, e.toStatus])).toEqual([
      ["status_changed", "in_progress", "done"],
      ["status_changed", "planned", "in_progress"],
      ["updated", "planned", "planned"],
      ["created", null, "planned"],
    ]);
    expect(history.map((e) => e.actor)).toEqual(["staff", "staff", "owner", "staff"]);
    expect(history[0].snapshot).toMatchObject({
      id,
      status: "done",
      participantsCount: 42,
    });

    // Lista com filtros de ano e situação.
    const all = await listHealthCampaignsAction(I.companyA, { year: 2027 });
    expect(all.ok && all.data.total).toBe(1);
    const planned = await listHealthCampaigns(staff, I.companyA, { status: "planned" });
    expect(planned.total).toBe(0);
    expect((await listHealthCampaigns(staff, I.companyA, { year: 2026 })).total).toBe(0);
  });

  it("REST: criar (201), listar com filtros, mostrar, alterar, histórico e catálogo", async () => {
    const res = await CREATE(
      req(staff, "POST", { ...CAMPAIGN, catalogCode: "MS-HIPERTENSAO" }),
      company(),
    );
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created).toMatchObject({
      catalogCode: "MS-HIPERTENSAO",
      catalogVersion: HEALTH_CAMPAIGN_CATALOG_VERSION,
    });
    const list = await LIST(
      req(staff, "GET", undefined, "?year=2027&status=planned"),
      company(),
    );
    expect(list.status).toBe(200);
    expect((await list.json()).total).toBe(1);
    const show = await SHOW(req(staff), campaignParams(created.id));
    expect((await show.json()).theme).toBe(CAMPAIGN.theme);
    const put = await UPDATE(
      req(staff, "PUT", {
        ...CAMPAIGN,
        catalogCode: "MS-HIPERTENSAO",
        responsibleName: "SESMT fictício",
      }),
      campaignParams(created.id),
    );
    expect(put.status).toBe(200);
    // PUT é substituição completa; o código do catálogo mantido preserva a versão do catálogo.
    expect(await put.json()).toMatchObject({
      responsibleName: "SESMT fictício",
      catalogVersion: HEALTH_CAMPAIGN_CATALOG_VERSION,
    });
    const history = await HISTORY(req(staff), campaignParams(created.id));
    expect((await history.json()).map((e: { eventType: string }) => e.eventType)).toEqual(
      ["updated", "created"],
    );
    const catalog = await CATALOG(req(staff));
    const body = await catalog.json();
    expect(body).toMatchObject({
      version: HEALTH_CAMPAIGN_CATALOG_VERSION,
      mandatory: false,
    });
    expect(body.entries).toHaveLength(22);
    // Os cinco campos obrigatórios (P5).
    const invalid = await CREATE(req(staff, "POST", {}), company());
    expect(invalid.status).toBe(422);
    expect(Object.keys((await invalid.json()).error.fields).sort()).toEqual(
      ["periodEnd", "periodStart", "responsibleName", "targetAudience", "theme"].sort(),
    );
    // Responsável indicado que não é membro do escritório.
    const outsider = await CREATE(
      req(staff, "POST", { ...CAMPAIGN, responsibleUserId: "owner-b" }),
      company(),
    );
    expect(outsider.status).toBe(422);
    // Mesmo código do catálogo no mesmo ano → 409.
    const duplicate = await CREATE(
      req(staff, "POST", { ...CAMPAIGN, catalogCode: "MS-HIPERTENSAO" }),
      company(),
    );
    expect(duplicate.status).toBe(409);
  });

  it("realizada sem registro da realização → 422 (app) e CHECK no banco; data futura recusada", async () => {
    const created = await createHealthCampaign(staff, I.companyA, CAMPAIGN);
    const noRecord = await UPDATE(
      req(staff, "PUT", { ...CAMPAIGN, status: "done" }),
      campaignParams(created.id),
    );
    expect(noRecord.status).toBe(422);
    expect((await noRecord.json()).error.fields).toMatchObject({
      performedOn: expect.any(String),
      executionRecord: expect.any(String),
    });
    const emptyExecution = await EXECUTION(
      req(staff, "PUT", { performedOn: "2026-11-20" }),
      campaignParams(created.id),
    );
    expect(emptyExecution.status).toBe(422);
    const future = await EXECUTION(
      req(staff, "PUT", { performedOn: "2099-01-01", executionRecord: "Fictício." }),
      campaignParams(created.id),
    );
    expect(future.status).toBe(422);
    // Backstop: o CHECK recusa "done" sem registro mesmo fora do app.
    expect(
      await sqlState(
        asActor(
          "staff",
          (tx) =>
            tx`update company_health_campaigns set status='done', updated_by='staff' where id=${created.id}`,
        ),
      ),
    ).toBe("23514");
    const ok = await EXECUTION(
      req(staff, "PUT", {
        performedOn: "2026-11-20",
        executionRecord: "Palestra fictícia.",
        participantsCount: "30",
      }),
      campaignParams(created.id),
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).status).toBe("done");
  });

  it("exclusão só de planejada (app e RLS); cancelada fica; histórico guarda a exclusão", async () => {
    const planned = await createHealthCampaign(staff, I.companyA, CAMPAIGN);
    const started = await createHealthCampaign(staff, I.companyA, {
      ...CAMPAIGN,
      theme: "Em andamento fictícia",
      status: "in_progress",
    });
    const refused = await REMOVE(req(staff, "DELETE"), campaignParams(started.id));
    expect(refused.status).toBe(422);
    expect((await refused.json()).error.message).toMatch(/Só campanha planejada/);
    // RLS: DELETE de campanha não planejada não atinge linha nenhuma, mesmo fora do app.
    const removed = (await asActor(
      "staff",
      (tx) =>
        tx`delete from company_health_campaigns where id=${started.id} returning id`,
    )) as unknown[];
    expect(removed).toHaveLength(0);
    // Cancelar em vez de excluir.
    const cancelled = await UPDATE(
      req(staff, "PUT", {
        ...CAMPAIGN,
        theme: "Em andamento fictícia",
        status: "cancelled",
      }),
      campaignParams(started.id),
    );
    expect((await cancelled.json()).status).toBe("cancelled");
    const execOnCancelled = await EXECUTION(
      req(staff, "PUT", { performedOn: "2026-11-20", executionRecord: "Fictício." }),
      campaignParams(started.id),
    );
    expect(execOnCancelled.status).toBe(422);

    const deleted = await deleteHealthCampaignAction(I.companyA, planned.id);
    expect(deleted.ok).toBe(true);
    expect(
      await admin`select id from company_health_campaigns where id=${planned.id}`,
    ).toHaveLength(0);
    const history = await HISTORY(req(staff), campaignParams(planned.id));
    expect((await history.json()).map((e: { eventType: string }) => e.eventType)).toEqual(
      ["deleted", "created"],
    );
    expect((await HISTORY(req(staff), campaignParams(UNKNOWN))).status).toBe(404);
  });

  it("sugestão do catálogo idempotente por (empresa, código, ano); data variável exige período", async () => {
    const first = await suggestHealthCampaignsAction(I.companyA, {
      year: 2027,
      responsibleName: "Enfermeira fictícia",
      items: [{ code: "MS-OUTUBRO-ROSA" }, { code: "MS-HIPERTENSAO" }],
    });
    if (!first.ok) throw new Error(first.error.message);
    expect(
      first.data.created.map((c) => [c.catalogCode, c.periodStart, c.periodEnd]),
    ).toEqual([
      ["MS-OUTUBRO-ROSA", "2027-10-01", "2027-10-31"],
      ["MS-HIPERTENSAO", "2027-04-01", "2027-05-31"],
    ]);
    expect(first.data.created.every((c) => c.status === "planned")).toBe(true);
    const again = await SUGGEST(
      req(staff, "POST", {
        year: 2027,
        responsibleName: "Outra pessoa",
        items: [{ code: "MS-OUTUBRO-ROSA" }, { code: "MS-DEZEMBRO-LARANJA" }],
      }),
      company(),
    );
    expect(again.status).toBe(201);
    const body = await again.json();
    expect(body.created.map((c: { catalogCode: string }) => c.catalogCode)).toEqual([
      "MS-DEZEMBRO-LARANJA",
    ]);
    expect(body.skipped).toEqual(["MS-OUTUBRO-ROSA"]);
    // Outro ano é outra campanha.
    const nextYear = await suggestHealthCampaignsAction(I.companyA, {
      year: 2028,
      responsibleName: "R",
      items: [{ code: "MS-OUTUBRO-ROSA" }],
    });
    expect(nextYear.ok && nextYear.data.created).toHaveLength(1);
    const [{ total }] =
      await admin`select count(*)::int as total from company_health_campaigns where catalog_code='MS-OUTUBRO-ROSA'`;
    expect(total).toBe(2);
    // Influenza: as datas de 2026 não valem para 2027; sem período confirmado → 422.
    const variable = await SUGGEST(
      req(staff, "POST", {
        year: 2027,
        responsibleName: "R",
        items: [{ code: "MS-INFLUENZA-2026" }],
      }),
      company(),
    );
    expect(variable.status).toBe(422);
    // Influenza de 2026 fora do ano de referência: o tema vem do catálogo, o período é da empresa.
    expect((await variable.json()).error.fields["items.0.periodStart"]).toMatch(
      /tema do catálogo, período definido pela empresa/,
    );
    const confirmed = await suggestHealthCampaignsAction(I.companyA, {
      year: 2027,
      responsibleName: "R",
      items: [
        { code: "MS-INFLUENZA-2026", periodStart: "2027-04-05", periodEnd: "2027-05-29" },
      ],
    });
    expect(confirmed.ok && confirmed.data.created[0]).toMatchObject({
      periodStart: "2027-04-05",
      periodEnd: "2027-05-29",
    });
    const events =
      await admin`select count(*)::int as total from company_health_campaign_events where event_type='created'`;
    expect(events[0].total).toBe(5);
    // Nada novo (todas já existiam no ano): 200 com created vazio.
    const nothing = await SUGGEST(
      req(staff, "POST", {
        year: 2027,
        responsibleName: "R",
        items: [{ code: "MS-OUTUBRO-ROSA" }, { code: "MS-HIPERTENSAO" }],
      }),
      company(),
    );
    expect(nothing.status).toBe(200);
    expect(await nothing.json()).toMatchObject({
      created: [],
      skipped: ["MS-OUTUBRO-ROSA", "MS-HIPERTENSAO"],
    });
  });

  it("transições: realizada é final; cancelada não vira realizada direto (app 422 e trigger)", async () => {
    const c = await createHealthCampaign(staff, I.companyA, CAMPAIGN);
    const done = await EXECUTION(
      req(staff, "PUT", {
        performedOn: "2026-11-20",
        executionRecord: "Palestra fictícia.",
      }),
      campaignParams(c.id),
    );
    expect(done.status).toBe(200);
    const body = await done.json();
    // REST PUT realizada → planejada: recusado.
    const back = await UPDATE(
      req(staff, "PUT", { ...body, status: "planned" }),
      campaignParams(c.id),
    );
    expect(back.status).toBe(422);
    expect((await back.json()).error.fields.status).toMatch(/final/);
    // Realizada: o PUT não muda o registro; o mesmo registro (GET → PUT) passa.
    const changed = await UPDATE(
      req(staff, "PUT", { ...body, executionRecord: "Outro registro." }),
      campaignParams(c.id),
    );
    expect(changed.status).toBe(422);
    const same = await UPDATE(
      req(staff, "PUT", { ...body, theme: "Tema corrigido (fictício)" }),
      campaignParams(c.id),
    );
    expect(same.status).toBe(200);
    // Correção pelo registro da realização: permitida, sem esvaziar.
    const fix = await EXECUTION(
      req(staff, "PUT", {
        performedOn: "2026-11-21",
        executionRecord: "Palestra fictícia corrigida.",
        participantsCount: 10,
      }),
      campaignParams(c.id),
    );
    expect(await fix.json()).toMatchObject({
      status: "done",
      performedOn: "2026-11-21",
      executionRecord: "Palestra fictícia corrigida.",
    });
    expect(
      (
        await EXECUTION(
          req(staff, "PUT", { performedOn: "2026-11-21", executionRecord: "  " }),
          campaignParams(c.id),
        )
      ).status,
    ).toBe(422);
    // Trigger: realizada → planejada fora do app.
    expect(
      await sqlState(
        asActor(
          "staff",
          (tx) =>
            tx`update company_health_campaigns set status='planned', updated_by='staff' where id=${c.id}`,
        ),
      ),
    ).toBe("23514");

    const x = await createHealthCampaign(staff, I.companyA, {
      ...CAMPAIGN,
      theme: "Cancelável",
    });
    const base = { ...CAMPAIGN, theme: "Cancelável" };
    await updateHealthCampaign(staff, I.companyA, x.id, { ...base, status: "cancelled" });
    const toDone = await UPDATE(
      req(staff, "PUT", {
        ...base,
        status: "done",
        performedOn: "2026-11-20",
        executionRecord: "Fictício.",
      }),
      campaignParams(x.id),
    );
    expect(toDone.status).toBe(422);
    expect((await toDone.json()).error.fields.status).toMatch(/planejada antes/);
    expect(
      await sqlState(
        asActor(
          "staff",
          (tx) =>
            tx`update company_health_campaigns set status='done', performed_on='2026-11-20', execution_record='Fictício.', updated_by='staff' where id=${x.id}`,
        ),
      ),
    ).toBe("23514");
    expect(
      (
        await UPDATE(
          req(staff, "PUT", { ...base, status: "in_progress" }),
          campaignParams(x.id),
        )
      ).status,
    ).toBe(422);
    const reopened = await UPDATE(
      req(staff, "PUT", { ...base, status: "planned" }),
      campaignParams(x.id),
    );
    expect((await reopened.json()).status).toBe("planned");
    await updateHealthCampaign(staff, I.companyA, x.id, {
      ...base,
      status: "in_progress",
    });
    const backToPlanned = await updateHealthCampaign(staff, I.companyA, x.id, {
      ...base,
      status: "planned",
    });
    expect(backToPlanned.status).toBe("planned");
  });

  it("GET → PUT devolve a própria campanha; catalogCode ausente mantém, null desvincula", async () => {
    const created = await CREATE(
      req(staff, "POST", {
        ...CAMPAIGN,
        catalogCode: "MS-OUTUBRO-ROSA",
        objective: "Obj.",
      }),
      company(),
    );
    const { id } = await created.json();
    const got = await (await SHOW(req(staff), campaignParams(id))).json();
    expect(got).toMatchObject({ goal: null, performedOn: null, participantsCount: null });
    const put = await UPDATE(req(staff, "PUT", got), campaignParams(id));
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({
      catalogCode: "MS-OUTUBRO-ROSA",
      catalogVersion: HEALTH_CAMPAIGN_CATALOG_VERSION,
      objective: "Obj.",
      goal: null,
    });
    const withoutCode = { ...got };
    delete withoutCode.catalogCode;
    const kept = await UPDATE(req(staff, "PUT", withoutCode), campaignParams(id));
    expect((await kept.json()).catalogCode).toBe("MS-OUTUBRO-ROSA");
    const unlinked = await UPDATE(
      req(staff, "PUT", { ...got, catalogCode: null }),
      campaignParams(id),
    );
    expect(await unlinked.json()).toMatchObject({
      catalogCode: null,
      catalogVersion: null,
    });
  });

  it("responsável: equipe com acesso à empresa; confere só quando muda; null limpa", async () => {
    await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_C}, 'org_a', '33444555000166', 'C Fictícia Ltda')`;
    await admin`insert into users (id,email) values ('client-user','c@example.test'),('scoped-c','sc@example.test'),('scoped-a','sa@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role,scoped_company_id) values
      ('org_a','client-user','client',null),
      ('org_a','scoped-c','collaborator',${COMPANY_C}),
      ('org_a','scoped-a','org:member',${I.companyA})`;
    const create = (responsibleUserId: string) =>
      CREATE(req(staff, "POST", { ...CAMPAIGN, responsibleUserId }), company());
    for (const refused of ["client-user", "scoped-c", "owner-b", "nobody"]) {
      const res = await create(refused);
      expect(res.status).toBe(422);
      expect((await res.json()).error.fields.responsibleUserId).toMatch(
        /equipe do escritório/,
      );
    }
    const ok = await create("scoped-a");
    expect(ok.status).toBe(201);
    const campaign = await ok.json();
    expect(campaign.responsibleUserId).toBe("scoped-a");
    // Perdeu o acesso à empresa depois: a edição sem trocar o responsável continua.
    await admin`update org_memberships set scoped_company_id=${COMPANY_C} where user_id='scoped-a'`;
    const unchanged = await UPDATE(
      req(staff, "PUT", { ...campaign, theme: "Tema revisto (fictício)" }),
      campaignParams(campaign.id),
    );
    expect(unchanged.status).toBe(200);
    // Indicar de novo quem não tem acesso: recusado; limpar com null: aceito.
    const cleared = await UPDATE(
      req(staff, "PUT", { ...campaign, responsibleUserId: null }),
      campaignParams(campaign.id),
    );
    expect((await cleared.json()).responsibleUserId).toBeNull();
    const again = await UPDATE(
      req(staff, "PUT", { ...campaign, responsibleUserId: "scoped-a" }),
      campaignParams(campaign.id),
    );
    expect(again.status).toBe(422);
  });

  it("filtro de ano traz as campanhas que cruzam o ano", async () => {
    await createHealthCampaign(staff, I.companyA, {
      ...CAMPAIGN,
      theme: "Virada de ano (fictícia)",
      periodStart: "2026-12-15",
      periodEnd: "2027-01-15",
    });
    const themes = async (year: number) =>
      (await listHealthCampaigns(staff, I.companyA, { year })).rows.map((r) => r.theme);
    expect(await themes(2026)).toEqual(["Virada de ano (fictícia)"]);
    expect(await themes(2027)).toEqual(["Virada de ano (fictícia)"]);
    expect(await themes(2028)).toEqual([]);
  });

  it("isolamento (404), perfil cliente (403), autoria forjada e histórico só inclusão", async () => {
    const created = await createHealthCampaign(staff, I.companyA, CAMPAIGN);
    // Outro tenant: a empresa não existe para ele.
    expect((await SHOW(req(ownerB), campaignParams(created.id))).status).toBe(404);
    expect((await LIST(req(ownerB), company())).status).toBe(404);
    expect(
      (await UPDATE(req(ownerB, "PUT", CAMPAIGN), campaignParams(created.id))).status,
    ).toBe(404);
    expect((await REMOVE(req(ownerB, "DELETE"), campaignParams(created.id))).status).toBe(
      404,
    );
    // Campanha de outra empresa pelo caminho da empresa errada.
    expect((await SHOW(req(staff), campaignParams(created.id, I.companyB))).status).toBe(
      404,
    );
    expect((await SHOW(req(staff), campaignParams(UNKNOWN))).status).toBe(404);
    // Perfil cliente: REST e Server Action recusam.
    const client = { ...owner, userId: "client-user", role: "client" };
    expect((await LIST(req(client), company())).status).toBe(403);
    expect((await CREATE(req(client, "POST", CAMPAIGN), company())).status).toBe(403);
    (requireOfficeStaff as jest.Mock).mockRejectedValueOnce(new ForbiddenError());
    const denied = await createHealthCampaignAction(I.companyA, CAMPAIGN);
    expect(!denied.ok && denied.error.code).toBe("FORBIDDEN");
    // Autoria vem da sessão: inserir em nome de outro ator é recusado pela RLS.
    expect(
      await sqlState(
        asActor(
          "staff",
          (tx) =>
            tx`insert into company_health_campaigns (org_id, company_id, reference_year, theme, period_start, period_end, target_audience, responsible_name, created_by, updated_by)
              values ('org_a', ${I.companyA}, 2027, 'Forjada', '2027-01-01', '2027-01-31', 'Todos', 'R', 'owner', 'owner')`,
        ),
      ),
    ).toBe("42501");
    // Histórico só inclusão para o app_runtime.
    expect(
      await sqlState(
        asActor(
          "staff",
          (tx) =>
            tx`update company_health_campaign_events set actor='x' where campaign_id=${created.id}`,
        ),
      ),
    ).toBe("42501");
    expect(
      await sqlState(
        asActor(
          "staff",
          (tx) =>
            tx`delete from company_health_campaign_events where campaign_id=${created.id}`,
        ),
      ),
    ).toBe("42501");
  });

  it("Medicina desligada: campanhas invisíveis (app 403, RLS sem linhas)", async () => {
    const created = await createHealthCampaign(staff, I.companyA, CAMPAIGN);
    await admin`update company_modules set enabled=false where company_id=${I.companyA} and module='medicine'`;
    expect((await LIST(req(staff), company())).status).toBe(403);
    expect((await SHOW(req(staff), campaignParams(created.id))).status).toBe(403);
    expect((await CREATE(req(staff, "POST", CAMPAIGN), company())).status).toBe(403);
    const visible = (await asActor(
      "staff",
      (tx) => tx`select id from company_health_campaigns`,
    )) as unknown[];
    expect(visible).toHaveLength(0);
    const events = (await asActor(
      "staff",
      (tx) => tx`select id from company_health_campaign_events`,
    )) as unknown[];
    expect(events).toHaveLength(0);
  });

  describe("integração com o PCMSO", () => {
    beforeEach(async () => {
      (htmlToPdf as jest.Mock).mockResolvedValue(Buffer.from("%PDF-1.7 fictício"));
      await admin`update companies set cnae='4120-4', main_activity='Construção de edifícios', risk_grade=3 where id=${I.companyA}`;
      await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status)
        values (${MEDICO}, 'org_a', 'Dra. Coordenadora Fictícia', '68001', 'physician', 'MA', '968', 'internal', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
        values ('org_a', ${I.companyA}, ${MEDICO}, '2026-01-01', 'owner')`;
      await admin`update risks set noxious_agent_code='02.01.001', possible_injuries='Perda auditiva induzida por ruído' where id=${I.riskA}`;
      const source = await registerMedicalRiskSource(owner, I.companyA, {
        kind: "internal",
        pgrId: I.pgrA,
      });
      await admin`update medical_risk_entries set status='validated', reviewed_by='prof', reviewed_at=now() where source_id=${source.id}`;
      await link(owner, MEDICO, {
        userId: "doctor",
        reason: "Coordenadora com acesso próprio.",
      });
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

    it("conferência avisa sem campanha no ciclo (não bloqueia) e deixa de avisar com campanha", async () => {
      await approvedPlan();
      const before = await getPcmsoReadinessOn(staff, I.companyA, "2026-12-01", {
        cycleStart: "2026-11-01",
      });
      const warning = before.items.find((i) => i.code === "health_campaigns");
      expect(warning).toMatchObject({
        severity: "warning",
        href: `/companies/${I.companyA}/health-campaigns`,
      });
      expect(warning!.message).toContain("01/11/2026 a 31/10/2027");
      expect(before.items.some((i) => i.severity === "not_available")).toBe(false);
      // Campanha cancelada ou fora do ciclo não conta.
      await createHealthCampaign(staff, I.companyA, {
        ...CAMPAIGN,
        periodStart: "2027-11-01",
        periodEnd: "2027-11-30",
      });
      const cancelled = await createHealthCampaign(staff, I.companyA, CAMPAIGN);
      await updateHealthCampaign(staff, I.companyA, cancelled.id, {
        ...CAMPAIGN,
        status: "cancelled",
      });
      const still = await getPcmsoReadinessOn(staff, I.companyA, "2026-12-01", {
        cycleStart: "2026-11-01",
      });
      expect(still.items.map((i) => i.code)).toContain("health_campaigns");
      await createHealthCampaign(staff, I.companyA, { ...CAMPAIGN, theme: "No ciclo" });
      const after = await getPcmsoReadinessOn(staff, I.companyA, "2026-12-01", {
        cycleStart: "2026-11-01",
      });
      expect(after.items.map((i) => i.code)).not.toContain("health_campaigns");
    });

    it("conferência usa o ciclo da prévia vigente (o mesmo da geração), não 12 meses a partir de hoje", async () => {
      await approvedPlan();
      const today = todayInSaoPaulo();
      const back = new Date(`${today}T12:00:00Z`);
      back.setUTCDate(back.getUTCDate() - 150);
      const cycleStart = back.toISOString().slice(0, 10);
      const end = new Date(back);
      end.setUTCDate(end.getUTCDate() + 5);
      // Campanha dentro do ciclo da prévia, já passada: fora de "hoje + 12 meses".
      await createHealthCampaign(staff, I.companyA, {
        ...CAMPAIGN,
        periodStart: cycleStart,
        periodEnd: end.toISOString().slice(0, 10),
      });
      const withoutPreview = await getPcmsoReadiness(staff, I.companyA);
      expect(withoutPreview.items.map((i) => i.code)).toContain("health_campaigns");
      await generateDocument(staff, I.companyA, { cycleStart });
      const withPreview = await getPcmsoReadiness(staff, I.companyA);
      expect(withPreview.items.map((i) => i.code)).not.toContain("health_campaigns");
    });

    it("bloco Ações de saúde gravado antes das campanhas: aviso; padrão antigo exato vira o atual na prévia", async () => {
      await approvedPlan();
      await admin`insert into pcmso_text_blocks (org_id, company_id, block_key, version, body, reverted_to_default, adopted_default_sha256, template_version, authored_by_medico_id, authored_by_user)
        values ('org_a', ${I.companyA}, 'health_actions', 1, ${PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS}, true,
          ${pcmsoTextSha256(PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS)}, 'pcmso-texto-2026.12-2', ${MEDICO}, 'doctor')`;
      const readiness = await getPcmsoReadiness(staff, I.companyA);
      const warning = readiness.items.find(
        (i) => i.code === "health_actions_text_outdated",
      );
      expect(warning).toMatchObject({
        severity: "warning",
        href: `/companies/${I.companyA}/pcmso-text`,
      });
      expect(warning!.message).toMatch(
        /O texto do bloco Ações de saúde foi editado antes da seção de campanhas — revise/,
      );
      const doc = await generateDocument(staff, I.companyA, { cycleStart: "2026-11-01" });
      const content = (await getDocument(staff, doc.id)).content as PcmsoContent;
      const block = content.textTemplate.blocks.find((b) => b.key === "health_actions")!;
      expect(block.body).toBe(getPcmsoTextBlock("health_actions")!.defaultBody);
      expect(block.body).not.toMatch(/pendente/);

      // Texto próprio do médico (diferente do padrão antigo) nunca é reescrito.
      const edited = `${PCMSO_HEALTH_ACTIONS_DEFAULT_BEFORE_CAMPAIGNS} Observação da coordenadora.`;
      await admin`insert into pcmso_text_blocks (org_id, company_id, block_key, version, body, template_version, authored_by_medico_id, authored_by_user)
        values ('org_a', ${I.companyA}, 'health_actions', 2, ${edited}, 'pcmso-texto-2026.12-2', ${MEDICO}, 'doctor')`;
      const second = await generateDocument(staff, I.companyA, {
        cycleStart: "2026-11-01",
      });
      const kept = (
        (await getDocument(staff, second.id)).content as PcmsoContent
      ).textTemplate.blocks.find((b) => b.key === "health_actions")!;
      expect(kept.body).toBe(edited);
    });

    it("prévia v6 traz só as campanhas persistidas da empresa no ciclo; PDF com a seção; v5 arquivada sem ela", async () => {
      const plan = await approvedPlan();
      const inCycle = await createHealthCampaign(staff, I.companyA, {
        ...CAMPAIGN,
        catalogCode: "MS-DIA-MUNDIAL-AUDICAO",
        theme: "Prevenção da perda auditiva (fictícia)",
        periodStart: "2027-03-03",
        periodEnd: "2027-03-03",
        targetAudience: "Expostos a ruído",
      });
      await createHealthCampaign(staff, I.companyA, {
        ...CAMPAIGN,
        theme: "Realizada fictícia",
        periodStart: "2026-11-05",
        periodEnd: "2026-11-10",
        status: "done",
        performedOn: "2026-11-10",
        executionRecord: "Aferição de pressão no refeitório (fictício).",
      });
      const cancelled = await createHealthCampaign(staff, I.companyA, {
        ...CAMPAIGN,
        theme: "Cancelada fictícia",
      });
      await updateHealthCampaign(staff, I.companyA, cancelled.id, {
        ...CAMPAIGN,
        theme: "Cancelada fictícia",
        status: "cancelled",
      });
      await createHealthCampaign(staff, I.companyA, {
        ...CAMPAIGN,
        theme: "Fora do ciclo fictícia",
        periodStart: "2027-12-01",
        periodEnd: "2027-12-31",
      });
      // Campanha de outro tenant nunca entra.
      await admin`insert into company_health_campaigns (org_id, company_id, reference_year, theme, period_start, period_end, target_audience, responsible_name, created_by, updated_by)
        values ('org_b', ${I.companyB}, 2027, 'Outro tenant fictício', '2027-02-01', '2027-02-28', 'Todos', 'R', 'owner-b', 'owner-b')`;

      const doc = await generateDocument(staff, I.companyA, { cycleStart: "2026-11-01" });
      const content = (await getDocument(staff, doc.id)).content as PcmsoContent;
      expect(content.schemaVersion).toBe(6);
      expect(content.pendingSections).toEqual([]);
      expect(content.healthCampaigns.items.map((c) => [c.theme, c.status])).toEqual([
        ["Realizada fictícia", "done"],
        ["Prevenção da perda auditiva (fictícia)", "planned"],
      ]);
      expect(content.healthCampaigns.items[1]).toMatchObject({
        catalogCode: inCycle.catalogCode,
        targetAudience: "Expostos a ruído",
        responsibleName: CAMPAIGN.responsibleName,
        statusLabel: "Planejada",
        origin: "Sugestão do catálogo (Ministério da Saúde)",
      });
      expect(JSON.stringify(content)).not.toContain("Outro tenant fictício");
      expect(JSON.stringify(content)).not.toContain("MS-JANEIRO-ROXO");
      expect(
        content.textTemplate.blocks.find((b) => b.key === "health_actions")!.body,
      ).toMatch(/seção de campanhas de saúde deste documento/);

      const pdf = await PDF(req(staff), {
        params: Promise.resolve({ id: I.companyA, docId: doc.id }),
      });
      expect(pdf.status).toBe(200);
      const html = (htmlToPdf as jest.Mock).mock.calls[0][0] as string;
      expect(html).toContain("Campanhas de saúde do ciclo");
      expect(html).toContain("Prevenção da perda auditiva (fictícia)");
      expect(html).toContain("03/03/2027");
      expect(html).not.toContain("Cancelada fictícia");
      expect(html).toContain("esquema v6");

      // Prévia v5 arquivada (antes da NOB-108): renderiza como antes, sem a seção nem o estilo.
      const v5 = { ...content, schemaVersion: 5 } as Partial<PcmsoContent>;
      delete v5.healthCampaigns;
      const hash = pcmsoContentHash(v5 as PcmsoContent);
      await admin`insert into pcmso_documents (org_id, company_id, version, cycle_start, cycle_end, exam_plan_id, content, content_sha256, risk_basis_digest, generated_by)
        values ('org_a', ${I.companyA}, 50, '2026-11-01', '2027-10-31', ${plan.id}, ${admin.json(v5 as never)}, ${hash},
          public.medical_risk_basis_digest('org_a', ${I.companyA}::uuid), 'staff')`;
      const [legacy] =
        await admin`select id from pcmso_documents where version = 50 and company_id = ${I.companyA}`;
      (htmlToPdf as jest.Mock).mockClear();
      const old = await PDF(req(staff), {
        params: Promise.resolve({ id: I.companyA, docId: legacy.id as string }),
      });
      expect(old.status).toBe(200);
      const oldHtml = (htmlToPdf as jest.Mock).mock.calls[0][0] as string;
      expect(oldHtml).toContain("esquema v5");
      expect(oldHtml).not.toContain("Campanhas de saúde do ciclo");
      expect(oldHtml).not.toContain("table.campaigns");
      expect(oldHtml).toContain("Planejamento das ações de saúde");
      // O conteúdo arquivado não muda com campanhas criadas depois.
      await createHealthCampaign(staff, I.companyA, {
        ...CAMPAIGN,
        theme: "Criada depois fictícia",
      });
      const reread = (await getDocument(staff, doc.id)).content as PcmsoContent;
      expect(pcmsoContentHash(reread)).toBe(doc.contentSha256);
    });
  });
});
