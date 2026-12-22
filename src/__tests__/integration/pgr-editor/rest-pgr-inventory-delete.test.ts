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

import { DELETE as RISK_DELETE } from "@/app/api/v1/pgr/[id]/risks/[riskId]/route";
import { GET as DEPENDENTS } from "@/app/api/v1/risks/[id]/dependents/route";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

function req(method: string, url = "http://localhost/api/v1", tenant = "org_a") {
  return new NextRequest(url, {
    method,
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": tenant,
      "x-dev-role": "owner",
    },
  });
}
const deleteCtx = (id: string, riskId: string) => ({
  params: Promise.resolve({ id, riskId }),
});
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

(shouldRun ? describe : describe.skip)("REST inventário do PGR — exclusões", () => {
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
  });

  it("DELETE risco pelo PGR → 204 e o risco some do inventário, guardado com a data de exclusão", async () => {
    const res = await RISK_DELETE(req("DELETE"), deleteCtx(PGR_IDS.pgrA, PGR_IDS.riskA));
    expect(res.status).toBe(204);
    const live = await admin`
      select id from public.risks where id = ${PGR_IDS.riskA} and deleted_at is null`;
    expect(live).toHaveLength(0);
    const kept = await admin`
      select id from public.risks where id = ${PGR_IDS.riskA} and deleted_at is not null`;
    expect(kept).toHaveLength(1);
  });

  it("DELETE com PGR assinado → 409", async () => {
    await admin`update public.pgr set published_at = now() where id = ${PGR_IDS.pgrA}`;
    const res = await RISK_DELETE(req("DELETE"), deleteCtx(PGR_IDS.pgrA, PGR_IDS.riskA));
    expect(res.status).toBe(409);
  });

  it("DELETE de risco de outro escritório → 404", async () => {
    const res = await RISK_DELETE(req("DELETE"), deleteCtx(PGR_IDS.pgrA, PGR_IDS.riskB));
    expect(res.status).toBe(404);
  });

  it("DELETE com id malformado → 404, nunca 500", async () => {
    const res = await RISK_DELETE(req("DELETE"), deleteCtx("abc", "def"));
    expect(res.status).toBe(404);
  });

  it("GET dependents → 200 com as contagens", async () => {
    const res = await DEPENDENTS(req("GET"), idCtx(PGR_IDS.riskA));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      assessments: 1,
      controlMeasures: 1,
      activeActionPlans: 0,
      pgrs: ["A Ltda · WU A"],
      issuedPgrs: [],
      gesId: PGR_IDS.gesA,
    });
  });

  it("GET dependents com excludePgrId do próprio PGR esconde-o da lista", async () => {
    const url = `http://localhost/api/v1?excludePgrId=${PGR_IDS.pgrA}`;
    const res = await DEPENDENTS(req("GET", url), idCtx(PGR_IDS.riskA));
    expect(res.status).toBe(200);
    expect((await res.json()).pgrs).toEqual([]);
  });

  it("GET dependents com excludePgrId inválido → 422", async () => {
    const url = "http://localhost/api/v1?excludePgrId=abc";
    const res = await DEPENDENTS(req("GET", url), idCtx(PGR_IDS.riskA));
    expect(res.status).toBe(422);
  });

  it("GET dependents de risco de outro escritório → 404", async () => {
    const res = await DEPENDENTS(req("GET"), idCtx(PGR_IDS.riskB));
    expect(res.status).toBe(404);
  });
});
