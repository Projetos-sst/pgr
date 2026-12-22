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
import { GET as REST_GET, POST as REST_POST } from "@/app/api/v1/ges/[id]/copy/route";
import {
  copyGesAction,
  previewGesCopyAction,
} from "@/shared/server/actions/pgr/ges-copy";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

const X = {
  companyC: "33333333-3333-3333-3333-3333333333c1",
  companyD: "33333333-3333-3333-3333-3333333333d1",
  workUnitC: "33333333-3333-3333-3333-3333333333c2",
  workUnitD: "33333333-3333-3333-3333-3333333333d2",
  pgrC: "33333333-3333-3333-3333-3333333333c3",
  roleEletricista: "33333333-3333-3333-3333-3333333333a1",
  roleServente: "33333333-3333-3333-3333-3333333333a2",
  roleDestEletricista: "33333333-3333-3333-3333-3333333333a3",
  riskA2: "33333333-3333-3333-3333-3333333333b1",
  epiCatalogC: "33333333-3333-3333-3333-3333333333e1",
  epiCatalogD: "33333333-3333-3333-3333-3333333333e2",
};

const asOwner = (tenantId: string) =>
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "pro", role: "owner" });

type Row = Record<string, unknown>;

function restRequest(
  method: string,
  id: string,
  opts: { query?: string; body?: Row } = {},
) {
  return new NextRequest(`http://localhost/api/v1/ges/${id}/copy${opts.query ?? ""}`, {
    method,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": "org_a",
      "x-dev-role": "owner",
    },
  });
}

function validInput(overrides: Row = {}) {
  return {
    companyId: X.companyC,
    workUnitId: X.workUnitC,
    name: "GES Copiado",
    jobRoles: [
      { jobRoleId: PGR_IDS.jobRoleA, workerCount: 5 },
      { jobRoleId: X.roleEletricista, workerCount: 2 },
      { jobRoleId: X.roleServente, workerCount: 0 },
    ],
    ...overrides,
  };
}

(shouldRun ? describe : describe.skip)("GES copy — server (issue #231)", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
    delete process.env.DEV_API_AUTH_BYPASS;
  });

  beforeEach(async () => {
    await seedPgrBase(admin);
    mockedGate.mockReset();
    asOwner("org_a");
    await admin.unsafe(`
      insert into public.companies (id, org_id, cnpj, razao_social) values
        ('${X.companyC}','org_a','33333333000133','C Ltda'),
        ('${X.companyD}','org_a','44444444000144','D Ltda');
      insert into public.company_modules (org_id, company_id, module, enabled) values
        ('org_a','${X.companyC}','pgr',true),
        ('org_a','${X.companyD}','pgr',true);
      insert into public.work_units (id, org_id, company_id, name, description) values
        ('${X.workUnitC}','org_a','${X.companyC}','WU C','desc'),
        ('${X.workUnitD}','org_a','${X.companyD}','WU D','desc');
      insert into public.pgr (id, org_id, company_id, work_unit_id) values
        ('${X.pgrC}','org_a','${X.companyC}','${X.workUnitC}');

      update public.ges set
        process_description = 'Processo origem', construction_type = 'Alvenaria',
        ceiling_height = 3.5, floor = 'Concreto', roof = 'Telha', lighting = 'Natural',
        ventilation = 'Cruzada', other_characteristics = 'Outras'
        where id = '${PGR_IDS.gesA}';
      update public.job_roles set cbo = '715210', sector = 'Obra',
        work_schedule = '08-17', description = 'Assenta tijolos'
        where id = '${PGR_IDS.jobRoleA}';
      update public.ges_job_roles set work_schedule = '07-16'
        where id = '${PGR_IDS.gesJobRoleA}';

      insert into public.job_roles (id, org_id, company_id, title, cbo) values
        ('${X.roleEletricista}','org_a','${PGR_IDS.companyA}','Eletricista Sênior','715615'),
        ('${X.roleServente}','org_a','${PGR_IDS.companyA}','Servente','717020'),
        ('${X.roleDestEletricista}','org_a','${X.companyC}','  ELETRICISTA   SENIOR ','999999');
      insert into public.ges_job_roles (org_id, ges_id, job_role_id, worker_count) values
        ('org_a','${PGR_IDS.gesA}','${X.roleEletricista}',4),
        ('org_a','${PGR_IDS.gesA}','${X.roleServente}',6);

      update public.risks set hazard = 'Ruído', sources = 'Serra', propagation = 'Aérea',
        exposure_time = 'habitual', possible_injuries = 'Perda auditiva',
        noxious_agent_code = '01.01.001', concentration_intensity = 85,
        measurement_unit = 'db_a'
        where id = '${PGR_IDS.riskA}';
      update public.control_measures set justification = 'Justificativa', monitoring = 'Mensal',
        action_what = 'O quê', action_how = 'Como', action_why = 'Por quê',
        action_tracking = 'Acompanhamento', action_measurement = 'Eficácia',
        action_responsible = 'Fulano', action_deadline = '2030-01-01', action_cost = 100,
        status = 'introduced'
        where id = '${PGR_IDS.controlMeasureA}';

      insert into public.risks (id, org_id, ges_id, agent_type, description, hazard) values
        ('${X.riskA2}','org_a','${PGR_IDS.gesA}','ergonomic','Postura inadequada','Postura');
      insert into public.control_measures (org_id, risk_id, control_level, applicable) values
        ('org_a','${X.riskA2}','ppe',true);
      insert into public.ergonomic_evaluations
        (org_id, risk_id, posture, posture_notes, method, notes, responsible, assessed_at) values
        ('org_a','${X.riskA2}','inadequate','Curvada','RULA','Obs NR17','Ergonomista','2020-02-02');
      insert into public.risk_assessments
        (org_id, risk_id, criterion, probability, severity, risk_level, assessed_at) values
        ('org_a','${X.riskA2}','qualitative',2,2,4,'2024-01-01');

      insert into public.epi_catalog (id, org_id, company_id, type, category_id, name) values
        ('${X.epiCatalogC}','org_a','${X.companyC}','epi','${PGR_IDS.categoryA}','Luva C'),
        ('${X.epiCatalogD}','org_a','${X.companyD}','epi','${PGR_IDS.categoryA}','Luva D');
      insert into public.epi_risk (org_id, catalog_id, risk_id, neutralization) values
        ('org_a','${X.epiCatalogC}','${X.riskA2}','does_not_neutralize'),
        ('org_a','${X.epiCatalogD}','${X.riskA2}','neutralizes');
    `);
  });

  async function rows<T extends Row>(query: string): Promise<T[]> {
    return admin.unsafe<T[]>(query);
  }

  async function countOf(query: string): Promise<number> {
    const [row] = await rows<{ c: number }>(query);
    return row.c;
  }

  async function copyOk(overrides: Row = {}) {
    const res = await copyGesAction(PGR_IDS.gesA, validInput(overrides));
    expect(res.ok).toBe(true);
    return res.ok ? res.data : { id: "", skippedEpis: -1 };
  }

  it("copia tudo o que vai e nada do que não vai", async () => {
    const { id, skippedEpis } = await copyOk();
    expect(skippedEpis).toBe(1);

    const [copy] = await rows(`select * from public.ges where id = '${id}'`);
    expect(copy).toMatchObject({
      org_id: "org_a",
      company_id: X.companyC,
      work_unit_id: X.workUnitC,
      name: "GES Copiado",
      process_description: "Processo origem",
      construction_type: "Alvenaria",
      floor: "Concreto",
      roof: "Telha",
      lighting: "Natural",
      ventilation: "Cruzada",
      other_characteristics: "Outras",
    });
    expect(Number(copy.ceiling_height)).toBe(3.5);

    const links = await rows(
      `select jr.title, jr.id as role_id, jr.company_id, jr.cbo, jr.sector,
              jr.description, jr.work_schedule as role_schedule,
              l.worker_count, l.work_schedule
         from public.ges_job_roles l join public.job_roles jr on jr.id = l.job_role_id
        where l.ges_id = '${id}' order by jr.title`,
    );
    expect(links.map((l) => [l.title, l.worker_count])).toEqual([
      ["  ELETRICISTA   SENIOR ", 2],
      ["Pedreiro", 5],
    ]);
    expect(links[0].role_id).toBe(X.roleDestEletricista);
    expect(links[0].cbo).toBe("999999");
    expect(links[1]).toMatchObject({
      company_id: X.companyC,
      cbo: "715210",
      sector: "Obra",
      description: "Assenta tijolos",
      role_schedule: "08-17",
      work_schedule: "07-16",
    });

    const copiedRisks = await rows(
      `select * from public.risks where ges_id = '${id}' order by description`,
    );
    expect(copiedRisks).toHaveLength(2);
    const noise = copiedRisks.find((r) => r.description === "Ruído contínuo");
    const posture = copiedRisks.find((r) => r.description === "Postura inadequada");
    expect(noise).toMatchObject({
      agent_type: "physical",
      hazard: "Ruído",
      sources: "Serra",
      propagation: "Aérea",
      exposure_time: "habitual",
      possible_injuries: "Perda auditiva",
      noxious_agent_code: "01.01.001",
      concentration_intensity: null,
      measurement_unit: null,
    });
    expect(posture).toMatchObject({ agent_type: "ergonomic", hazard: "Postura" });
    expect(noise?.id).not.toBe(PGR_IDS.riskA);

    const copiedAssessments = await rows(
      `select ra.pending_validation, ra.validated_by, ra.measured_value, r.description
         from public.risk_assessments ra join public.risks r on r.id = ra.risk_id
        where r.ges_id = '${id}' order by r.description`,
    );
    expect(copiedAssessments).toEqual([
      {
        pending_validation: true,
        validated_by: null,
        measured_value: null,
        description: "Postura inadequada",
      },
      {
        pending_validation: true,
        validated_by: null,
        measured_value: null,
        description: "Ruído contínuo",
      },
    ]);

    const measures = await rows(
      `select cm.*, r.description as risk_description from public.control_measures cm
         join public.risks r on r.id = cm.risk_id where r.ges_id = '${id}'
         order by r.description`,
    );
    expect(measures).toHaveLength(2);
    expect(measures[0]).toMatchObject({
      risk_description: "Postura inadequada",
      control_level: "ppe",
      applicable: true,
    });
    expect(measures[1]).toMatchObject({
      risk_description: "Ruído contínuo",
      control_level: "elimination",
      applicable: false,
      justification: "Justificativa",
      monitoring: "Mensal",
      action_what: "O quê",
      action_how: "Como",
      action_why: "Por quê",
      action_tracking: "Acompanhamento",
      action_measurement: "Eficácia",
      action_responsible: null,
      action_deadline: null,
      action_cost: null,
      status: null,
    });

    const nr17 = await rows(
      `select e.*, r.description as risk_description
         from public.ergonomic_evaluations e
         join public.risks r on r.id = e.risk_id where r.ges_id = '${id}'`,
    );
    expect(nr17).toHaveLength(1);
    expect(nr17[0]).toMatchObject({
      risk_description: "Postura inadequada",
      posture: "inadequate",
      posture_notes: "Curvada",
      method: "RULA",
      notes: "Obs NR17",
      responsible: null,
      psychosocial_campaign_id: null,
      pending_validation: true,
    });
    expect(String(nr17[0].assessed_at)).not.toContain("2020-02-02");

    const epis = await rows(
      `select er.catalog_id, er.neutralization, r.description as risk_description
         from public.epi_risk er join public.risks r on r.id = er.risk_id
        where r.ges_id = '${id}' order by r.description`,
    );
    expect(epis.map((e) => [e.risk_description, e.catalog_id, e.neutralization])).toEqual(
      [
        ["Postura inadequada", X.epiCatalogC, "does_not_neutralize"],
        ["Ruído contínuo", PGR_IDS.epiCatalogA, "neutralizes"],
      ],
    );

    expect(
      await countOf(
        `select count(*)::int as c from public.employees where ges_id = '${id}'`,
      ),
    ).toBe(0);
    expect(
      await countOf(
        `select count(*)::int as c from public.pgr_ges where ges_id = '${id}'`,
      ),
    ).toBe(0);
  });

  it("origem e cópia são independentes", async () => {
    const { id } = await copyOk();
    await admin.unsafe(
      `update public.risks set description = 'Editado na cópia' where ges_id = '${id}'`,
    );
    await admin.unsafe(
      `update public.ges set name = 'Origem editada' where id = '${PGR_IDS.gesA}'`,
    );
    await admin.unsafe(
      `update public.control_measures set justification = 'Mudou'
        where risk_id = '${PGR_IDS.riskA}'`,
    );
    const source = await rows(
      `select description from public.risks
        where ges_id = '${PGR_IDS.gesA}' order by description`,
    );
    expect(source.map((r) => r.description)).toEqual([
      "Postura inadequada",
      "Ruído contínuo",
    ]);
    const [copy] = await rows(`select name from public.ges where id = '${id}'`);
    expect(copy.name).toBe("GES Copiado");
    const copiedMeasures = await rows(
      `select cm.justification from public.control_measures cm
         join public.risks r on r.id = cm.risk_id
        where r.ges_id = '${id}' and cm.justification is not null`,
    );
    expect(copiedMeasures.map((m) => m.justification)).toEqual(["Justificativa"]);
  });

  it("expostos do destino são os informados, função nova é criada e 0 não leva a função", async () => {
    const { id } = await copyOk();
    const created = await rows(
      `select title from public.job_roles
        where company_id = '${X.companyC}' order by title`,
    );
    expect(created.map((r) => r.title)).toEqual(["  ELETRICISTA   SENIOR ", "Pedreiro"]);
    expect(
      await countOf(
        `select count(*)::int as c from public.ges_job_roles where ges_id = '${id}'`,
      ),
    ).toBe(2);
  });

  it("duas funções da origem com o mesmo nome normalizado viram um vínculo com a soma", async () => {
    const roleEletricistaCaixaAlta = "33333333-3333-3333-3333-3333333333a4";
    await admin.unsafe(`
      insert into public.job_roles (id, org_id, company_id, title) values
        ('${roleEletricistaCaixaAlta}','org_a','${PGR_IDS.companyA}','ELETRICISTA SÊNIOR ');
      insert into public.ges_job_roles (org_id, ges_id, job_role_id, worker_count) values
        ('org_a','${PGR_IDS.gesA}','${roleEletricistaCaixaAlta}',1);
    `);
    const { id } = await copyOk({
      jobRoles: [
        { jobRoleId: PGR_IDS.jobRoleA, workerCount: 5 },
        { jobRoleId: X.roleEletricista, workerCount: 2 },
        { jobRoleId: roleEletricistaCaixaAlta, workerCount: 3 },
        { jobRoleId: X.roleServente, workerCount: 0 },
      ],
    });
    expect(
      await countOf(
        `select count(*)::int as c from public.ges_job_roles where ges_id = '${id}'`,
      ),
    ).toBe(2);
    expect(
      await countOf(
        `select worker_count as c from public.ges_job_roles
          where ges_id = '${id}' and job_role_id = '${X.roleDestEletricista}'`,
      ),
    ).toBe(5);
  });

  it("todas as funções com 0 criam o GES sem vínculos nem funções novas", async () => {
    const { id } = await copyOk({
      jobRoles: [
        { jobRoleId: PGR_IDS.jobRoleA, workerCount: 0 },
        { jobRoleId: X.roleEletricista, workerCount: 0 },
        { jobRoleId: X.roleServente, workerCount: 0 },
      ],
    });
    expect(
      await countOf(
        `select count(*)::int as c from public.ges_job_roles where ges_id = '${id}'`,
      ),
    ).toBe(0);
    expect(
      await countOf(
        `select count(*)::int as c from public.job_roles
          where company_id = '${X.companyC}'`,
      ),
    ).toBe(1);
  });

  it("função faltando, sobrando ou repetida dá VALIDATION", async () => {
    const missing = await copyGesAction(
      PGR_IDS.gesA,
      validInput({ jobRoles: [{ jobRoleId: PGR_IDS.jobRoleA, workerCount: 1 }] }),
    );
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("VALIDATION");

    const extra = await copyGesAction(
      PGR_IDS.gesA,
      validInput({
        jobRoles: [
          { jobRoleId: PGR_IDS.jobRoleA, workerCount: 1 },
          { jobRoleId: X.roleEletricista, workerCount: 1 },
          { jobRoleId: X.roleServente, workerCount: 1 },
          { jobRoleId: X.roleDestEletricista, workerCount: 1 },
        ],
      }),
    );
    expect(extra.ok).toBe(false);
    if (!extra.ok) expect(extra.error.code).toBe("VALIDATION");

    const repeated = await copyGesAction(
      PGR_IDS.gesA,
      validInput({
        jobRoles: [
          { jobRoleId: PGR_IDS.jobRoleA, workerCount: 1 },
          { jobRoleId: PGR_IDS.jobRoleA, workerCount: 2 },
          { jobRoleId: X.roleEletricista, workerCount: 1 },
          { jobRoleId: X.roleServente, workerCount: 1 },
        ],
      }),
    );
    expect(repeated.ok).toBe(false);
    if (!repeated.ok) expect(repeated.error.code).toBe("VALIDATION");

    expect(
      await countOf(
        `select count(*)::int as c from public.ges where company_id = '${X.companyC}'`,
      ),
    ).toBe(0);
  });

  it("falha no meio (PGR de outra empresa) não deixa GES, função nem risco", async () => {
    const res = await copyGesAction(PGR_IDS.gesA, validInput({ pgrId: PGR_IDS.pgrA }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("VALIDATION");

    expect(
      await countOf(
        `select count(*)::int as c from public.ges where name = 'GES Copiado'`,
      ),
    ).toBe(0);
    expect(
      await countOf(
        `select count(*)::int as c from public.job_roles
          where title = 'Pedreiro' and company_id = '${X.companyC}'`,
      ),
    ).toBe(0);
    expect(await countOf(`select count(*)::int as c from public.risks`)).toBe(3);
  });

  it("com pgrId a cópia fica vinculada ao PGR", async () => {
    const { id } = await copyOk({ pgrId: X.pgrC });
    const links = await rows(`select pgr_id from public.pgr_ges where ges_id = '${id}'`);
    expect(links.map((l) => l.pgr_id)).toEqual([X.pgrC]);
  });

  it("PGR publicado recusa a cópia vinculada", async () => {
    await admin.unsafe(
      `update public.pgr set published_at = now() where id = '${X.pgrC}'`,
    );
    const res = await copyGesAction(PGR_IDS.gesA, validInput({ pgrId: X.pgrC }));
    expect(res.ok).toBe(false);
    expect(
      await countOf(
        `select count(*)::int as c from public.ges where name = 'GES Copiado'`,
      ),
    ).toBe(0);
  });

  it("GES de outro escritório dá NOT_FOUND na prévia e na cópia", async () => {
    const preview = await previewGesCopyAction(PGR_IDS.gesB);
    expect(preview.ok).toBe(false);
    if (!preview.ok) expect(preview.error.code).toBe("NOT_FOUND");

    const copy = await copyGesAction(PGR_IDS.gesB, validInput());
    expect(copy.ok).toBe(false);
    if (!copy.ok) expect(copy.error.code).toBe("NOT_FOUND");
  });

  it("unidade de outra empresa é recusada", async () => {
    const res = await copyGesAction(
      PGR_IDS.gesA,
      validInput({ workUnitId: X.workUnitD }),
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("VALIDATION");
      expect(res.error.fields).toEqual({
        workUnitId: "Escolha uma unidade da empresa de destino.",
      });
    }
    expect(
      await countOf(
        `select count(*)::int as c from public.ges where name = 'GES Copiado'`,
      ),
    ).toBe(0);
  });

  it("serviço PGR desligado na origem ou no destino dá FORBIDDEN", async () => {
    await admin.unsafe(
      `update public.company_modules set enabled = false
        where company_id = '${X.companyC}' and module = 'pgr'`,
    );
    const destination = await copyGesAction(PGR_IDS.gesA, validInput());
    expect(destination.ok).toBe(false);
    if (!destination.ok) expect(destination.error.code).toBe("FORBIDDEN");

    await admin.unsafe(
      `update public.company_modules set enabled = true
        where company_id = '${X.companyC}' and module = 'pgr'`,
    );
    await admin.unsafe(
      `update public.company_modules set enabled = false
        where company_id = '${PGR_IDS.companyA}' and module = 'pgr'`,
    );
    const source = await copyGesAction(PGR_IDS.gesA, validInput());
    expect(source.ok).toBe(false);
    if (!source.ok) expect(source.error.code).toBe("FORBIDDEN");
    const preview = await previewGesCopyAction(PGR_IDS.gesA);
    expect(preview.ok).toBe(false);
    if (!preview.ok) expect(preview.error.code).toBe("FORBIDDEN");
  });

  it("prévia conta o que vai, o que não vai e funções existentes no destino", async () => {
    const res = await previewGesCopyAction(PGR_IDS.gesA, X.companyC);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data).toMatchObject({
      name: "GES A",
      companyId: PGR_IDS.companyA,
      companyName: "A Ltda",
      workUnitName: "WU A",
      riskCount: 2,
      measureCount: 2,
      epiCount: 2,
      skippedEpiCount: 1,
      nr17Count: 1,
      pendingAssessmentCount: 2,
    });
    const byTitle = new Map(res.data.jobRoles.map((r) => [r.title, r]));
    expect(byTitle.get("Pedreiro")).toMatchObject({
      sourceWorkerCount: 3,
      existsAtDestination: false,
    });
    expect(byTitle.get("Eletricista Sênior")).toMatchObject({
      sourceWorkerCount: 4,
      existsAtDestination: true,
    });

    const noDestination = await previewGesCopyAction(PGR_IDS.gesA);
    expect(noDestination.ok).toBe(true);
    if (noDestination.ok) {
      expect(noDestination.data.jobRoles.every((r) => !r.existsAtDestination)).toBe(true);
    }
  });

  it("REST GET devolve a prévia e valida companyId", async () => {
    const res = await REST_GET(
      restRequest("GET", PGR_IDS.gesA, { query: `?companyId=${X.companyC}` }),
      { params: Promise.resolve({ id: PGR_IDS.gesA }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.riskCount).toBe(2);
    expect(body.skippedEpiCount).toBe(1);

    const invalid = await REST_GET(
      restRequest("GET", PGR_IDS.gesA, { query: "?companyId=nao-e-uuid" }),
      { params: Promise.resolve({ id: PGR_IDS.gesA }) },
    );
    expect(invalid.status).toBe(422);

    const foreign = await REST_GET(restRequest("GET", PGR_IDS.gesB), {
      params: Promise.resolve({ id: PGR_IDS.gesB }),
    });
    expect(foreign.status).toBe(404);
  });

  it("REST POST copia (201) e respeita a trava do PGR", async () => {
    const res = await REST_POST(
      restRequest("POST", PGR_IDS.gesA, { body: validInput({ pgrId: X.pgrC }) }),
      { params: Promise.resolve({ id: PGR_IDS.gesA }) },
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.skippedEpis).toBe(1);
    expect(
      await countOf(
        `select count(*)::int as c from public.pgr_ges where ges_id = '${body.id}'`,
      ),
    ).toBe(1);

    await admin.unsafe(
      `update public.pgr set published_at = now() where id = '${X.pgrC}'`,
    );
    const locked = await REST_POST(
      restRequest("POST", PGR_IDS.gesA, {
        body: validInput({ name: "Outra", pgrId: X.pgrC }),
      }),
      { params: Promise.resolve({ id: PGR_IDS.gesA }) },
    );
    expect(locked.status).toBeGreaterThanOrEqual(400);
    expect(
      await countOf(`select count(*)::int as c from public.ges where name = 'Outra'`),
    ).toBe(0);
  });
});
