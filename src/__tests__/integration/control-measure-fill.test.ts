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
jest.mock("@/shared/integrations/agents", () => ({
  requestControlMeasureSuggestions: jest.fn(),
  requestControlMeasureFill: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { requestControlMeasureFill } from "@/shared/integrations/agents";
import { POST as FILL } from "@/app/api/v1/risks/[id]/control-measure-fill/route";
import {
  AI_CONTROL_MEASURE_KIND,
  type SuggestedControlMeasure,
} from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { fillControlMeasureAction } from "@/shared/server/actions/pgr/ai-control-measures";
import { FREE_AI_SUGGESTION_MONTHLY_QUOTA } from "@/shared/tenant/plan";

import { adminClient, applyMigrations } from "./_helpers/db";
import { seedPgrBase, PGR_IDS } from "./_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
const mockedModel = jest.mocked(requestControlMeasureFill);

const asOwner = (tenantId: string) =>
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "free", role: "owner" });

const collective: SuggestedControlMeasure = {
  controlLevel: "collective_protection",
  actionWhat: "Enclausurar a prensa",
  actionHow: "Instalar cabine acústica",
  actionTracking: "Inspeção mensal da cabine",
  actionMeasurement: "Dosimetria semestral",
};

const focus = {
  controlLevel: "collective_protection",
  status: "introduced",
  actionWhat: "",
};

function restReq(body: unknown, tenant = "org_a") {
  return new NextRequest("http://localhost/api/v1", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": tenant,
      "x-dev-role": "owner",
    },
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function countUsage(admin: ReturnType<typeof postgres>): Promise<number> {
  const [row] = await admin<{ c: number }[]>`
    select count(*)::int as c from public.ai_usage_events
    where org_id = 'org_a' and kind = ${AI_CONTROL_MEASURE_KIND}`;
  return row.c;
}

async function countMeasures(admin: ReturnType<typeof postgres>): Promise<number> {
  const [row] = await admin<{ c: number }[]>`
    select count(*)::int as c from public.control_measures where risk_id = ${PGR_IDS.riskA}`;
  return row.c;
}

(shouldRun ? describe : describe.skip)("control-measure-fill", () => {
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
    mockedModel.mockReset();
    asOwner("org_a");
  });

  it("Server Action: devolve a medida do nível, manda o foco à IA e registra 1 uso", async () => {
    mockedModel.mockResolvedValue([collective]);
    const res = await fillControlMeasureAction(PGR_IDS.riskA, focus);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.measure).toEqual(collective);
    expect(mockedModel).toHaveBeenCalledWith(
      expect.objectContaining({ description: "Ruído contínuo" }),
      expect.objectContaining({
        controlLevel: "collective_protection",
        status: "introduced",
      }),
    );
    expect(await countUsage(admin)).toBe(1);
  });

  it("Server Action: nível já cadastrado (edição) ainda devolve a medida", async () => {
    mockedModel.mockResolvedValue([{ ...collective, controlLevel: "elimination" }]);
    const res = await fillControlMeasureAction(PGR_IDS.riskA, {
      controlLevel: "elimination",
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.measure?.controlLevel).toBe("elimination");
  });

  it("Server Action: sem medida do nível → measure null e nenhum uso registrado", async () => {
    mockedModel.mockResolvedValue([{ ...collective, controlLevel: "ppe" }]);
    const res = await fillControlMeasureAction(PGR_IDS.riskA, focus);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.measure).toBeNull();
      expect(res.data.suggestedDeadline).toBeNull();
    }
    expect(await countUsage(admin)).toBe(0);
  });

  it("Server Action: foco inválido → VALIDATION, sem chamar a IA", async () => {
    const res = await fillControlMeasureAction(PGR_IDS.riskA, { controlLevel: "x" });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("VALIDATION");
    expect(mockedModel).not.toHaveBeenCalled();
  });

  it("Server Action: risco de outra org → FK_NOT_FOUND, sem chamar a IA nem gastar cota", async () => {
    const res = await fillControlMeasureAction(PGR_IDS.riskB, focus);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FK_NOT_FOUND");
    expect(mockedModel).not.toHaveBeenCalled();
    expect(await countUsage(admin)).toBe(0);
  });

  it("Server Action: cota do plano free estourada → QUOTA_EXCEEDED, sem chamar a IA", async () => {
    await admin.unsafe(
      `insert into public.ai_usage_events (org_id, kind)
       select 'org_a', '${AI_CONTROL_MEASURE_KIND}'
       from generate_series(1, ${FREE_AI_SUGGESTION_MONTHLY_QUOTA})`,
    );
    const res = await fillControlMeasureAction(PGR_IDS.riskA, focus);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("QUOTA_EXCEEDED");
    expect(mockedModel).not.toHaveBeenCalled();
  });

  it("Server Action: não grava nada em control_measures", async () => {
    mockedModel.mockResolvedValue([collective]);
    const before = await countMeasures(admin);
    await fillControlMeasureAction(PGR_IDS.riskA, focus);
    expect(await countMeasures(admin)).toBe(before);
  });

  it("REST POST: 200 com a medida e o prazo, sem gravar", async () => {
    mockedModel.mockResolvedValue([collective]);
    const before = await countMeasures(admin);
    const res = await FILL(restReq(focus), ctx(PGR_IDS.riskA));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.measure).toEqual(collective);
    expect(await countMeasures(admin)).toBe(before);
  });

  it("REST POST: risco de outra org não chama a IA", async () => {
    const res = await FILL(restReq(focus), ctx(PGR_IDS.riskB));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(mockedModel).not.toHaveBeenCalled();
  });

  it("REST POST: foco inválido → 422", async () => {
    const res = await FILL(restReq({ controlLevel: "x" }), ctx(PGR_IDS.riskA));
    expect(res.status).toBe(422);
    expect(mockedModel).not.toHaveBeenCalled();
  });
});
