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
import { GET as REST_GET_GES } from "@/app/api/v1/ges/[id]/route";
import {
  DELETE as REST_DELETE,
  GET as REST_GET,
  PUT as REST_PUT,
} from "@/app/api/v1/ges/[id]/exposed-workers/route";
import { listGes } from "@/shared/db/repositories/ges";
import { GES_ALREADY_VERSIONED_MESSAGE } from "@/shared/domains/pgr/ges-lineage";
import {
  clearGesExposedWorkersAction,
  createGesVersionAction,
  getGesAction,
  setGesExposedWorkersAction,
} from "@/shared/server/actions/pgr/ges";
import { copyGesAction } from "@/shared/server/actions/pgr/ges-copy";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
const REASON = "Turnos alternados e terceiros";

type Row = Record<string, unknown>;

function rest(method: string, id: string, opts: { body?: Row; tenant?: string } = {}) {
  return new NextRequest(`http://localhost/api/v1/ges/${id}/exposed-workers`, {
    method,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": opts.tenant ?? "org_a",
      "x-dev-role": "owner",
      "x-dev-user": "user_rest",
    },
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

(shouldRun ? describe : describe.skip)("Número de expostos do GES — ajuste", () => {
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
    mockedGate.mockResolvedValue({
      userId: "user_action",
      tenantId: "org_a",
      plan: "free",
      role: "owner",
    });
  });

  async function gesRow(id: string) {
    const [row] = await admin<
      {
        informed: number | null;
        reason: string | null;
        by: string | null;
        at: Date | null;
      }[]
    >`
      select exposed_workers_informed as informed, exposed_workers_reason as reason,
             exposed_workers_informed_by as by, exposed_workers_informed_at as at
        from public.ges where id = ${id}`;
    return row;
  }

  describe("Server Action", () => {
    it("grava valor, justificativa, quem (do contexto) e quando (servidor)", async () => {
      const before = Date.now();
      const result = await setGesExposedWorkersAction(PGR_IDS.gesA, {
        informed: 12,
        reason: REASON,
      });

      expect(result.ok).toBe(true);
      const row = await gesRow(PGR_IDS.gesA);
      expect(row).toMatchObject({ informed: 12, reason: REASON, by: "user_action" });
      expect(row.at?.getTime()).toBeGreaterThanOrEqual(before - 2000);
      expect(result.ok && result.data).toMatchObject({
        computed: 3,
        informed: 12,
        effective: 12,
        adjusted: true,
        reason: REASON,
        informedBy: "user_action",
      });
    });

    it("quem vem do contexto, nunca do corpo", async () => {
      const withIntruder = { informed: 5, reason: REASON, informedBy: "intruso" };

      await setGesExposedWorkersAction(PGR_IDS.gesA, withIntruder);

      expect((await gesRow(PGR_IDS.gesA)).by).toBe("user_action");
    });

    it("voltar ao calculado limpa os quatro campos", async () => {
      await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });

      const cleared = await clearGesExposedWorkersAction(PGR_IDS.gesA);

      expect(cleared.ok).toBe(true);
      expect(await gesRow(PGR_IDS.gesA)).toEqual({
        informed: null,
        reason: null,
        by: null,
        at: null,
      });
      const ges = await getGesAction(PGR_IDS.gesA);
      expect(ges.ok && ges.data.exposed).toMatchObject({ effective: 3, adjusted: false });
    });

    it("GES de outro escritório e inexistente dão NOT_FOUND", async () => {
      const other = await setGesExposedWorkersAction(PGR_IDS.gesB, {
        informed: 4,
        reason: REASON,
      });
      const missing = await clearGesExposedWorkersAction(
        "99999999-9999-9999-9999-999999999999",
      );

      expect(other.ok ? null : other.error.code).toBe("NOT_FOUND");
      expect(missing.ok ? null : missing.error.code).toBe("NOT_FOUND");
      expect((await gesRow(PGR_IDS.gesB)).informed).toBeNull();
    });

    it.each([
      [{ informed: 0, reason: REASON }],
      [{ informed: -2, reason: REASON }],
      [{ informed: 2.5, reason: REASON }],
      [{ informed: 4, reason: "curta" }],
    ])("valida %j", async (input) => {
      const result = await setGesExposedWorkersAction(PGR_IDS.gesA, input);

      expect(result.ok ? null : result.error.code).toBe("VALIDATION");
      expect((await gesRow(PGR_IDS.gesA)).informed).toBeNull();
    });

    it("GES com versão sucessora recusa o ajuste", async () => {
      const version = await createGesVersionAction(PGR_IDS.gesA);
      expect(version.ok).toBe(true);

      const result = await setGesExposedWorkersAction(PGR_IDS.gesA, {
        informed: 4,
        reason: REASON,
      });

      expect(result.ok ? null : result.error).toMatchObject({
        code: "VALIDATION",
        message: GES_ALREADY_VERSIONED_MESSAGE,
      });
    });
  });

  describe("REST /api/v1/ges/[id]/exposed-workers", () => {
    it("GET devolve calculado, informado, efetivo e metadados", async () => {
      const res = await REST_GET(rest("GET", PGR_IDS.gesA), ctx(PGR_IDS.gesA));

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        computed: 3,
        informed: null,
        effective: 3,
        adjusted: false,
        reason: null,
        informedBy: null,
        informedAt: null,
      });
    });

    it("PUT grava com o usuário do cabeçalho de desenvolvimento e responde 200", async () => {
      const res = await REST_PUT(
        rest("PUT", PGR_IDS.gesA, { body: { informed: 9, reason: REASON } }),
        ctx(PGR_IDS.gesA),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        computed: 3,
        informed: 9,
        effective: 9,
        adjusted: true,
        informedBy: "user_rest",
      });
      expect((await gesRow(PGR_IDS.gesA)).by).toBe("user_rest");
    });

    it("PUT inválido responde 422", async () => {
      const res = await REST_PUT(
        rest("PUT", PGR_IDS.gesA, { body: { informed: 0, reason: REASON } }),
        ctx(PGR_IDS.gesA),
      );

      expect(res.status).toBe(422);
    });

    it("DELETE volta ao calculado e responde 204", async () => {
      await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 9, reason: REASON });

      const res = await REST_DELETE(rest("DELETE", PGR_IDS.gesA), ctx(PGR_IDS.gesA));

      expect(res.status).toBe(204);
      expect((await gesRow(PGR_IDS.gesA)).informed).toBeNull();
    });

    it("outro escritório responde 404 em GET, PUT e DELETE", async () => {
      const get = await REST_GET(rest("GET", PGR_IDS.gesB), ctx(PGR_IDS.gesB));
      const put = await REST_PUT(
        rest("PUT", PGR_IDS.gesB, { body: { informed: 3, reason: REASON } }),
        ctx(PGR_IDS.gesB),
      );
      const del = await REST_DELETE(rest("DELETE", PGR_IDS.gesB), ctx(PGR_IDS.gesB));

      expect([get.status, put.status, del.status]).toEqual([404, 404, 404]);
      expect((await gesRow(PGR_IDS.gesB)).informed).toBeNull();
    });

    it("GES com versão sucessora: PUT responde 422", async () => {
      await createGesVersionAction(PGR_IDS.gesA);

      const res = await REST_PUT(
        rest("PUT", PGR_IDS.gesA, { body: { informed: 4, reason: REASON } }),
        ctx(PGR_IDS.gesA),
      );

      expect(res.status).toBe(422);
    });
  });

  describe("consumidores do efetivo", () => {
    it("listGes e GET /ges/[id] devolvem o efetivo; sem ajuste, o calculado", async () => {
      const plain = await listGes("org_a", {});
      expect(plain.rows.find((r) => r.id === PGR_IDS.gesA)?.exposedWorkers).toBe(3);
      expect(plain.totalWorkers).toBe(3);

      await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });

      const list = await listGes("org_a", {});
      expect(list.rows.find((r) => r.id === PGR_IDS.gesA)?.exposedWorkers).toBe(12);
      expect(list.totalWorkers).toBe(12);

      const res = await REST_GET_GES(
        new NextRequest(`http://localhost/api/v1/ges/${PGR_IDS.gesA}`, {
          headers: { "x-dev-tenant": "org_a", "x-dev-role": "owner" },
        }),
        ctx(PGR_IDS.gesA),
      );
      expect((await res.json()).exposedWorkers).toBe(12);
    });

    it("o total da listagem não conta a versão anterior", async () => {
      await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });
      const version = await createGesVersionAction(PGR_IDS.gesA);
      expect(version.ok).toBe(true);

      const list = await listGes("org_a", {});

      expect(list.totalWorkers).toBe(12);
    });
  });

  describe("cópia e versão", () => {
    it("copyGes não leva o ajuste", async () => {
      await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });

      const copied = await copyGesAction(PGR_IDS.gesA, {
        companyId: PGR_IDS.companyA,
        workUnitId: PGR_IDS.workUnitA,
        name: "GES Copiado",
        jobRoles: [{ jobRoleId: PGR_IDS.jobRoleA, workerCount: 2 }],
      });

      expect(copied.ok).toBe(true);
      const id = copied.ok ? copied.data.id : "";
      expect(await gesRow(id)).toEqual({
        informed: null,
        reason: null,
        by: null,
        at: null,
      });
    });

    it("createGesVersion leva o ajuste como está", async () => {
      await setGesExposedWorkersAction(PGR_IDS.gesA, { informed: 12, reason: REASON });
      const before = await gesRow(PGR_IDS.gesA);

      const version = await createGesVersionAction(PGR_IDS.gesA);

      const id = version.ok ? version.data.id : "";
      expect(await gesRow(id)).toEqual(before);
    });
  });

  describe("restrições do banco", () => {
    it("recusa informado sem justificativa e justificativa curta", async () => {
      const incomplete = admin`
        update public.ges set exposed_workers_informed = 5 where id = ${PGR_IDS.gesA}`;
      const short = admin`
        update public.ges set exposed_workers_informed = 5,
          exposed_workers_reason = 'curta', exposed_workers_informed_by = 'u',
          exposed_workers_informed_at = now() where id = ${PGR_IDS.gesA}`;
      const zero = admin`
        update public.ges set exposed_workers_informed = 0,
          exposed_workers_reason = ${REASON}, exposed_workers_informed_by = 'u',
          exposed_workers_informed_at = now() where id = ${PGR_IDS.gesA}`;

      await expect(incomplete).rejects.toMatchObject({ code: "23514" });
      await expect(short).rejects.toMatchObject({ code: "23514" });
      await expect(zero).rejects.toMatchObject({ code: "23514" });
    });
  });
});
