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

import { DELETE } from "@/app/api/v1/risks/[id]/route";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { deleteRiskFromPgrAction } from "@/shared/server/actions/pgr/pgr-risks";
import { deleteRiskAction } from "@/shared/server/actions/pgr/risks";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
const ISSUED_PGR = "11111111-1111-1111-1111-1111111111e9";

function restDelete(id: string) {
  return DELETE(
    new NextRequest(`http://localhost/api/v1/risks/${id}`, {
      method: "DELETE",
      headers: { "x-dev-tenant": "org_a", "x-dev-role": "owner" },
    }),
    { params: Promise.resolve({ id }) },
  );
}

(shouldRun ? describe : describe.skip)(
  "Exclusão de risco de GES que está em PGR emitido",
  () => {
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
        userId: "u",
        tenantId: "org_a",
        plan: "free",
        role: "owner",
      });
    });

    async function issuePgrWithGesA() {
      await admin`
        insert into public.pgr (id, org_id, company_id, work_unit_id, issued_at, published_at)
        values (${ISSUED_PGR}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, '2026-11-01', now())`;
      await admin`
        insert into public.pgr_ges (org_id, pgr_id, ges_id)
        values ('org_a', ${ISSUED_PGR}, ${PGR_IDS.gesA})`;
    }

    async function riskStillThere(): Promise<boolean> {
      const rows = await admin`select id from public.risks where id = ${PGR_IDS.riskA}`;
      return rows.length === 1;
    }

    it("pela tela do GES e pela lista de riscos, a exclusão é barrada", async () => {
      await issuePgrWithGesA();

      const result = await deleteRiskAction(PGR_IDS.riskA);

      expect(result.ok).toBe(false);
      expect(result.ok ? null : result.error.code).toBe("ALREADY_SIGNED");
      expect(await riskStillThere()).toBe(true);
    });

    it("pela API, DELETE /api/v1/risks/{id} devolve 409", async () => {
      await issuePgrWithGesA();

      const response = await restDelete(PGR_IDS.riskA);

      expect(response.status).toBe(409);
      expect(await riskStillThere()).toBe(true);
    });

    it("pelo inventário de um PGR em rascunho, o GES em outro PGR emitido também barra", async () => {
      await issuePgrWithGesA();

      const result = await deleteRiskFromPgrAction(PGR_IDS.pgrA, PGR_IDS.riskA);

      expect(result.ok).toBe(false);
      expect(result.ok ? null : result.error.code).toBe("ALREADY_SIGNED");
      expect(await riskStillThere()).toBe(true);
    });

    it("com o GES só em rascunho, a exclusão esconde o risco e guarda quem e quando", async () => {
      const result = await deleteRiskAction(PGR_IDS.riskA);

      expect(result.ok).toBe(true);
      const [row] = await admin<{ deleted_at: Date | null; deleted_by: string | null }[]>`
        select deleted_at, deleted_by from public.risks where id = ${PGR_IDS.riskA}`;
      expect(row.deleted_at).not.toBeNull();
      expect(row.deleted_by).toBe("u");
      const children = await admin`
        select id from public.risk_assessments where risk_id = ${PGR_IDS.riskA}`;
      expect(children).toHaveLength(1);
    });
  },
);
