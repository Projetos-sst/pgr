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

import { GET as GET_QUEUE } from "@/app/api/v1/ges/[id]/analysis-queue/route";
import { ForbiddenError } from "@/shared/auth/errors";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import { toRiskValuesFromSuggestion } from "@/shared/domains/pgr/ai-risk-suggestion";
import { createRisks } from "@/shared/db/repositories/risks";
import { getGesAnalysisQueueAction } from "@/shared/server/actions/pgr/risk-analysis-queue";
import { FREE_AI_SUGGESTION_MONTHLY_QUOTA } from "@/shared/tenant/plan";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const I = PGR_IDS;
const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

const asOwner = (tenantId: string, plan: "free" | "pro" = "free") =>
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan, role: "owner" });

const RISK_NO_MEASURE = "11111111-1111-1111-1111-1111111111f1";
const RISK_INCOMPLETE = "11111111-1111-1111-1111-1111111111f2";
const RISK_COVERED = "11111111-1111-1111-1111-1111111111f3";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function restRequest() {
  return new NextRequest("http://localhost/api/v1/ges/x/analysis-queue", {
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

(shouldRun ? describe : describe.skip)("fila de análise de riscos do GES", () => {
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
    await admin.unsafe("delete from public.ai_usage_events");
    mockedGate.mockReset();
    asOwner("org_a");
  });

  it("monta a fila do mais velho ao mais novo, sem os riscos cobertos; risco com medida sem responsável ou prazo entra na etapa de medidas", async () => {
    await seedCoverageRisks(admin);

    const res = await getGesAnalysisQueueAction(I.gesA);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.queue.map((item) => [item.id, item.step])).toEqual([
      [I.riskA, "analysis"],
      [RISK_INCOMPLETE, "measures"],
      [RISK_NO_MEASURE, "measures"],
    ]);
  });

  it("riscos gravados no mesmo lote entram na fila na ordem em que foram aceitos", async () => {
    await admin.unsafe(`delete from public.risks where ges_id = '${I.gesA}'`);
    const hazards = ["Ruído", "Calor", "Vibração", "Poeira", "Umidade"];
    const created = await createRisks(
      "org_a",
      hazards.map((hazard) =>
        toRiskValuesFromSuggestion(I.gesA, {
          agentType: "physical",
          hazard,
          description: `Lote ${hazard}`,
        }),
      ),
    );

    const res = await getGesAnalysisQueueAction(I.gesA);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.queue.map((item) => item.id)).toEqual(created.map((risk) => risk.id));
    expect(res.data.queue.map((item) => item.hazard)).toEqual(hazards);
  });

  it("estima a cota: análise 1 por risco sem avaliação, medidas 1 por item da fila", async () => {
    await seedCoverageRisks(admin);

    const res = await getGesAnalysisQueueAction(I.gesA);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.quota).toEqual([
      {
        kind: AI_RISK_ASSESSMENT_FILL_KIND,
        needed: 1,
        remaining: FREE_AI_SUGGESTION_MONTHLY_QUOTA,
        enough: true,
      },
      {
        kind: AI_CONTROL_MEASURE_KIND,
        needed: 3,
        remaining: FREE_AI_SUGGESTION_MONTHLY_QUOTA,
        enough: true,
      },
    ]);
  });

  it("conta o consumo do mês corrente e sinaliza cota insuficiente", async () => {
    await seedCoverageRisks(admin);
    await admin.unsafe(`
      insert into public.ai_usage_events (org_id, kind)
      select 'org_a', '${AI_CONTROL_MEASURE_KIND}'
      from generate_series(1, ${FREE_AI_SUGGESTION_MONTHLY_QUOTA - 1});
      insert into public.ai_usage_events (org_id, kind, created_at)
      values ('org_a', '${AI_RISK_ASSESSMENT_FILL_KIND}', now() - interval '3 months');
    `);

    const res = await getGesAnalysisQueueAction(I.gesA);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.quota).toEqual([
      {
        kind: AI_RISK_ASSESSMENT_FILL_KIND,
        needed: 1,
        remaining: FREE_AI_SUGGESTION_MONTHLY_QUOTA,
        enough: true,
      },
      { kind: AI_CONTROL_MEASURE_KIND, needed: 3, remaining: 1, enough: false },
    ]);
  });

  it("plano pro: cota ilimitada", async () => {
    await seedCoverageRisks(admin);
    asOwner("org_a", "pro");

    const res = await getGesAnalysisQueueAction(I.gesA);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.quota.map((item) => [item.remaining, item.enough])).toEqual([
      [null, true],
      [null, true],
    ]);
  });

  it("GES de outro escritório → NOT_FOUND", async () => {
    const res = await getGesAnalysisQueueAction(I.gesB);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("NOT_FOUND");
  });

  it("papel client → FORBIDDEN", async () => {
    mockedGate.mockRejectedValue(new ForbiddenError());

    const res = await getGesAnalysisQueueAction(I.gesA);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FORBIDDEN");
  });

  it("REST GET /ges/{id}/analysis-queue devolve o mesmo corpo da Server Action", async () => {
    await seedCoverageRisks(admin);

    const action = await getGesAnalysisQueueAction(I.gesA);
    const res = await GET_QUEUE(restRequest(), ctx(I.gesA));

    expect(res.status).toBe(200);
    expect(action.ok).toBe(true);
    if (!action.ok) return;
    expect(await res.json()).toEqual(JSON.parse(JSON.stringify(action.data)));
  });

  it("REST: GES de outro escritório → 404", async () => {
    const res = await GET_QUEUE(restRequest(), ctx(I.gesB));

    expect(res.status).toBe(404);
  });
});
