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

import { GET as LIST_RISKS } from "@/app/api/v1/ges/[id]/risks/route";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { listGesRisksAction } from "@/shared/server/actions/pgr/ges";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const I = PGR_IDS;
const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

const asOwner = (tenantId: string) =>
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "free", role: "owner" });

const RISK_NO_MEASURE = "11111111-1111-1111-1111-1111111111f1";
const RISK_INCOMPLETE = "11111111-1111-1111-1111-1111111111f2";
const RISK_COVERED = "11111111-1111-1111-1111-1111111111f3";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function restRequest(query = "") {
  return new NextRequest(`http://localhost/api/v1/ges/x/risks${query}`, {
    method: "GET",
    headers: { "x-dev-tenant": "org_a", "x-dev-role": "owner" },
  });
}

async function seedCoverageRisks(admin: ReturnType<typeof postgres>): Promise<void> {
  await admin.unsafe(`
    insert into public.risks (id, org_id, ges_id, agent_type, description, hazard, created_at) values
      ('${RISK_NO_MEASURE}','org_a','${I.gesA}','chemical','Poeira fina','Poeira','2030-01-03T00:00:00Z'),
      ('${RISK_INCOMPLETE}','org_a','${I.gesA}','physical','Calor intenso','Calor','2030-01-02T00:00:00Z'),
      ('${RISK_COVERED}','org_a','${I.gesA}','ergonomic','Postura','Postura','2030-01-01T00:00:00Z');

    insert into public.risk_assessments
      (org_id, risk_id, criterion, probability, severity, risk_level, result, assessed_at) values
      ('org_a','${RISK_NO_MEASURE}','qualitative',3,3,9,'moderate','2025-01-01'),
      ('org_a','${RISK_INCOMPLETE}','qualitative',4,4,16,'substantial','2025-01-01'),
      ('org_a','${RISK_COVERED}','qualitative',2,2,4,'tolerable','2025-01-01');

    insert into public.control_measures (org_id, risk_id, control_level, applicable) values
      ('org_a','${RISK_INCOMPLETE}','ppe',true),
      ('org_a','${RISK_COVERED}','ppe',true);
  `);
}

(shouldRun ? describe : describe.skip)("listGesRisks — riscos do GES", () => {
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
  });

  it("lista com cobertura e classificação, mais recentes primeiro", async () => {
    await seedCoverageRisks(admin);

    const res = await listGesRisksAction(I.gesA);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.total).toBe(4);
    expect(
      res.data.rows.map((row) => [row.id, row.coverage, row.result, row.riskLevel]),
    ).toEqual([
      [RISK_NO_MEASURE, "no_measure", "moderate", 9],
      [RISK_INCOMPLETE, "incomplete", "substantial", 16],
      [RISK_COVERED, "covered", "tolerable", 4],
      [I.riskA, "not_assessed", null, 9],
    ]);
    expect(res.data.rows[0]).toMatchObject({
      agentType: "chemical",
      hazard: "Poeira",
      description: "Poeira fina",
    });
  });

  it("a avaliação vigente é a mais recente por data de avaliação", async () => {
    await admin.unsafe(`
      insert into public.risk_assessments
        (org_id, risk_id, criterion, probability, severity, risk_level, result, assessed_at) values
        ('org_a','${I.riskA}','qualitative',5,5,25,'intolerable','2025-06-01'),
        ('org_a','${I.riskA}','qualitative',1,1,1,'trivial','2023-01-01');
    `);

    const res = await listGesRisksAction(I.gesA);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const row = res.data.rows.find((item) => item.id === I.riskA);
    expect(row).toMatchObject({ result: "intolerable", riskLevel: 25 });
  });

  it("25 riscos paginados de 20 em 20, sem repetir nem faltar", async () => {
    await admin.unsafe(`
      insert into public.risks (org_id, ges_id, agent_type, description, created_at)
      select 'org_a', '${I.gesA}', 'physical', 'Risco paginado ' || n,
             timestamptz '2031-01-01 00:00:00+00'
      from generate_series(1, 24) n;
    `);

    const first = await listGesRisksAction(I.gesA, { page: 1, pageSize: 20 });
    const second = await listGesRisksAction(I.gesA, { page: 2, pageSize: 20 });

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.data.total).toBe(25);
    expect(second.data.total).toBe(25);
    expect(first.data.rows).toHaveLength(20);
    expect(second.data.rows).toHaveLength(5);
    const ids = [...first.data.rows, ...second.data.rows].map((row) => row.id);
    expect(new Set(ids).size).toBe(25);
    const all = await admin<{ id: string }[]>`
      select id from public.risks where ges_id = ${I.gesA}`;
    expect([...ids].sort()).toEqual(all.map((row) => row.id).sort());
  });

  it("GES de outro escritório → NOT_FOUND", async () => {
    const res = await listGesRisksAction(I.gesB);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("NOT_FOUND");
  });

  it("serviço PGR desligado na empresa → FORBIDDEN, não lista vazia", async () => {
    await admin.unsafe(`
      update public.company_modules set enabled = false
      where company_id = '${I.companyA}' and module = 'pgr';
    `);

    const res = await listGesRisksAction(I.gesA);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FORBIDDEN");
  });

  it("REST GET /ges/{id}/risks devolve a mesma página da Server Action", async () => {
    await seedCoverageRisks(admin);

    const action = await listGesRisksAction(I.gesA, { page: 1, pageSize: 2 });
    const res = await LIST_RISKS(restRequest("?page=1&pageSize=2"), ctx(I.gesA));

    expect(res.status).toBe(200);
    expect(action.ok).toBe(true);
    if (!action.ok) return;
    expect(await res.json()).toEqual(JSON.parse(JSON.stringify(action.data)));
  });

  it("REST: GES de outro escritório → 404", async () => {
    const res = await LIST_RISKS(restRequest(), ctx(I.gesB));

    expect(res.status).toBe(404);
  });
});
