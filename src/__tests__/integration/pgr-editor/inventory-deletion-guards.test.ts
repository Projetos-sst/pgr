import postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));

import { DELETE as COMPANY_DELETE } from "@/app/api/v1/companies/[id]/route";
import { DELETE as GES_DELETE } from "@/app/api/v1/ges/[id]/route";
import { DELETE as PGR_GES_DELETE } from "@/app/api/v1/pgr/[id]/ges/[gesId]/route";
import { DELETE as WORK_UNIT_DELETE } from "@/app/api/v1/work-units/[id]/route";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { getInternalMedicalSources } from "@/shared/db/repositories/medical-risk-sources";
import { getPendingItemGroups } from "@/shared/db/repositories/pending-items";
import { deleteCompanyAction } from "@/shared/server/actions/pgr/companies";
import { deleteGesAction } from "@/shared/server/actions/pgr/ges";
import { removeGesFromPgrAction } from "@/shared/server/actions/pgr/pgr-ges";
import { deleteRiskAction } from "@/shared/server/actions/pgr/risks";
import { deleteWorkUnitAction } from "@/shared/server/actions/pgr/work-units";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

type Sql = ReturnType<typeof postgres>;

const mockedGate = jest.mocked(requireOfficeStaff);
const HASH = "a".repeat(64);
const MACHINE_CATEGORY = "11111111-1111-1111-1111-1111111111c7";
const MACHINE_CATALOG = "11111111-1111-1111-1111-1111111111c8";

function restRequest(method: string) {
  return new NextRequest("http://localhost/api/v1", {
    method,
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": "org_a",
      "x-dev-role": "owner",
    },
  });
}

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

(shouldRun ? describe : describe.skip)("Exclusões que preservam o inventário", () => {
  let admin: Sql;
  let runtime: Sql;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    runtime = postgres(String(APP_RUNTIME_URL), { max: 1, prepare: false });
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });
  afterAll(async () => {
    await runtime.end({ timeout: 5 });
    await admin.end({ timeout: 5 });
    delete process.env.DEV_API_AUTH_BYPASS;
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    mockedGate.mockReset();
    mockedGate.mockResolvedValue({
      userId: "u",
      tenantId: "org_a",
      plan: "free",
      role: "owner",
    });
  });

  async function runtimeCount(table: string, column: string, id: string) {
    return runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_a', true)`;
      const [row] = await tx.unsafe<{ n: number }[]>(
        `select count(*)::int as n from public.${table} where ${column} = '${id}'`,
      );
      return row.n;
    });
  }

  async function adminCount(table: string, column: string, id: string) {
    const [row] = await admin.unsafe<{ n: number }[]>(
      `select count(*)::int as n from public.${table} where ${column} = '${id}'`,
    );
    return row.n;
  }

  async function publishPgrA() {
    await admin`update public.pgr set published_at = now() where id = ${PGR_IDS.pgrA}`;
  }

  async function approvalEvent(kind: string, assignmentId: string | null) {
    const [row] = await admin<{ id: string }[]>`
        insert into public.pgr_document_approvals
          (org_id, pgr_id, kind, assignment_id, author_user_id, reviewer_user_id,
           reviewer_identity, snapshot_sha256, template_sha256, actor, reason)
        values ('org_a', ${PGR_IDS.pgrA}, ${kind}, ${assignmentId}, 'autor', 'revisor',
          ${kind === "assigned" ? "{}" : null}::jsonb,
          ${kind === "approved" ? HASH : null}, ${kind === "approved" ? HASH : null},
          'owner', 'motivo')
        returning id`;
    return row.id;
  }

  async function approvePgrA() {
    await approvalEvent("required", null);
    const assignmentId = await approvalEvent("assigned", null);
    await approvalEvent("approved", assignmentId);
  }

  describe("excluir GES", () => {
    it("só em rascunho: o GES some com riscos, avaliações e funções, e tudo fica guardado", async () => {
      const result = await deleteGesAction(PGR_IDS.gesA);

      expect(result.ok).toBe(true);
      const [row] = await admin<{ deleted: boolean; deleted_by: string | null }[]>`
          select deleted_at is not null as deleted, deleted_by
          from public.ges where id = ${PGR_IDS.gesA}`;
      expect(row).toEqual({ deleted: true, deleted_by: "u" });
      expect(await adminCount("risks", "ges_id", PGR_IDS.gesA)).toBe(1);
      expect(await adminCount("risk_assessments", "risk_id", PGR_IDS.riskA)).toBe(1);
      expect(await adminCount("ges_job_roles", "ges_id", PGR_IDS.gesA)).toBe(1);

      expect(await runtimeCount("ges", "id", PGR_IDS.gesA)).toBe(0);
      expect(await runtimeCount("risks", "ges_id", PGR_IDS.gesA)).toBe(0);
      expect(await runtimeCount("risk_assessments", "risk_id", PGR_IDS.riskA)).toBe(0);
      expect(await runtimeCount("ges_job_roles", "ges_id", PGR_IDS.gesA)).toBe(0);
      expect(await adminCount("pgr_ges", "ges_id", PGR_IDS.gesA)).toBe(0);
      const [employee] = await admin<{ ges_id: string | null }[]>`
          select ges_id from public.employees where id = ${PGR_IDS.employeeA}`;
      expect(employee.ges_id).toBeNull();
    });

    it("pela API devolve 204 e guarda o GES", async () => {
      const response = await GES_DELETE(restRequest("DELETE"), idCtx(PGR_IDS.gesA));

      expect(response.status).toBe(204);
      expect(await adminCount("ges", "id", PGR_IDS.gesA)).toBe(1);
      expect(await runtimeCount("ges", "id", PGR_IDS.gesA)).toBe(0);
    });

    it("com máquina instalada continua barrado", async () => {
      await admin`
          insert into public.categories (id, org_id, type, name)
          values (${MACHINE_CATEGORY}, 'org_a', 'machine', 'Serra')`;
      await admin`
          insert into public.epi_catalog (id, org_id, type, category_id, name)
          values (${MACHINE_CATALOG}, 'org_a', 'machine', ${MACHINE_CATEGORY}, 'Serra')`;
      await admin`
          insert into public.machine_installations
            (org_id, company_id, work_unit_id, ges_id, catalog_id, catalog_name, mode,
             quantity, description, created_by, updated_by)
          values ('org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, ${PGR_IDS.gesA},
            ${MACHINE_CATALOG}, 'Serra', 'group', 1, 'Bancada', 'seed', 'seed')`;

      const result = await deleteGesAction(PGR_IDS.gesA);

      expect(result.ok ? null : result.error.code).toBe("IN_USE");
      expect(await runtimeCount("ges", "id", PGR_IDS.gesA)).toBe(1);
    });
  });

  describe("excluir empresa e unidade", () => {
    it("empresa com GES em PGR emitido é barrada pela ação e pela API", async () => {
      await publishPgrA();

      const result = await deleteCompanyAction(PGR_IDS.companyA);
      const response = await COMPANY_DELETE(
        restRequest("DELETE"),
        idCtx(PGR_IDS.companyA),
      );

      expect(result.ok ? null : result.error.code).toBe("ALREADY_SIGNED");
      expect(response.status).toBe(409);
      expect(await adminCount("risks", "id", PGR_IDS.riskA)).toBe(1);
    });

    it("empresa com inventário só em rascunho é barrada e o inventário fica", async () => {
      const result = await deleteCompanyAction(PGR_IDS.companyA);

      expect(result.ok ? null : result.error.code).toBe("IN_USE");
      expect(await adminCount("risks", "id", PGR_IDS.riskA)).toBe(1);
    });

    it("empresa cujo inventário já foi excluído continua barrada, para não apagar o guardado", async () => {
      expect((await deleteRiskAction(PGR_IDS.riskA)).ok).toBe(true);

      const result = await deleteCompanyAction(PGR_IDS.companyA);

      expect(result.ok ? null : result.error.code).toBe("IN_USE");
      expect(await adminCount("risks", "id", PGR_IDS.riskA)).toBe(1);
    });

    it("unidade com GES em PGR emitido é barrada pela ação e pela API", async () => {
      await publishPgrA();

      const result = await deleteWorkUnitAction(PGR_IDS.workUnitA);
      const response = await WORK_UNIT_DELETE(
        restRequest("DELETE"),
        idCtx(PGR_IDS.workUnitA),
      );

      expect(result.ok ? null : result.error.code).toBe("ALREADY_SIGNED");
      expect(response.status).toBe(409);
      expect(await adminCount("risks", "id", PGR_IDS.riskA)).toBe(1);
    });

    it("unidade com inventário só em rascunho é barrada e o inventário fica", async () => {
      const result = await deleteWorkUnitAction(PGR_IDS.workUnitA);

      expect(result.ok ? null : result.error.code).toBe("IN_USE");
      expect(await adminCount("risks", "id", PGR_IDS.riskA)).toBe(1);
    });
  });

  describe("desvincular GES de PGR", () => {
    it("PGR aprovado e sem assinatura recusa pela ação e pela API", async () => {
      await approvePgrA();

      const result = await removeGesFromPgrAction(PGR_IDS.pgrA, PGR_IDS.gesA);
      const response = await PGR_GES_DELETE(restRequest("DELETE"), {
        params: Promise.resolve({ id: PGR_IDS.pgrA, gesId: PGR_IDS.gesA }),
      });

      expect(result.ok ? null : result.error.code).toBe("ALREADY_SIGNED");
      expect(response.status).toBe(409);
      expect(await adminCount("pgr_ges", "pgr_id", PGR_IDS.pgrA)).toBe(1);
    });
  });

  describe("leitores com SQL próprio não trazem risco excluído", () => {
    const OTHER_GES = "11111111-1111-1111-1111-1111111111f7";
    const OTHER_RISK = "11111111-1111-1111-1111-1111111111f8";

    async function seedLiveRisk(gesId: string) {
      await admin`
        insert into public.risks (id, org_id, ges_id, agent_type, description)
        values (${OTHER_RISK}, 'org_a', ${gesId}, 'chemical', 'Vapor de solvente')`;
    }

    it("fontes de risco da medicina e pendências ignoram o risco excluído", async () => {
      await seedLiveRisk(PGR_IDS.gesA);
      expect((await deleteRiskAction(PGR_IDS.riskA)).ok).toBe(true);

      const sources = await getInternalMedicalSources("org_a", PGR_IDS.companyA, [
        PGR_IDS.pgrA,
      ]);
      const pending = await getPendingItemGroups("org_a", "u");

      expect(JSON.stringify(sources)).not.toContain(PGR_IDS.riskA);
      expect(JSON.stringify(sources)).toContain(OTHER_RISK);
      expect(JSON.stringify(pending)).not.toContain(PGR_IDS.riskA);
    });

    it("fontes de risco da medicina e pendências ignoram o GES excluído", async () => {
      await admin`
        insert into public.ges (id, org_id, company_id, work_unit_id, name)
        values (${OTHER_GES}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, 'GES vizinho')`;
      await admin`
        insert into public.pgr_ges (org_id, pgr_id, ges_id) values ('org_a', ${PGR_IDS.pgrA}, ${OTHER_GES})`;
      await seedLiveRisk(OTHER_GES);
      expect((await deleteGesAction(PGR_IDS.gesA)).ok).toBe(true);

      const sources = await getInternalMedicalSources("org_a", PGR_IDS.companyA, [
        PGR_IDS.pgrA,
      ]);
      const pending = await getPendingItemGroups("org_a", "u");

      expect(JSON.stringify(sources)).not.toContain(PGR_IDS.riskA);
      expect(JSON.stringify(sources)).toContain(OTHER_RISK);
      expect(JSON.stringify(pending)).not.toContain(PGR_IDS.gesA);
    });
  });
});
