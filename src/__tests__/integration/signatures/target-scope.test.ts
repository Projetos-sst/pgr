/**
 * NOB-110 (0123, revisão): as superfícies GENÉRICAS de assinatura (criar, status, assinar
 * manualmente) conferem se a sessão enxerga o ALVO sob a RLS dela — PGR e inspeção têm escopo do
 * ator por empresa, e a solicitação só tem a policy de tenant. Colaborador com escopo só na
 * empresa A2 não alcança PGR nem inspeção da empresa A pelo id da solicitação. Dados fictícios.
 */
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const mockStaff = jest.fn();
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator", "org:admin", "org:member"]),
  requireOfficeStaff: () => mockStaff(),
}));

import type postgres from "postgres";

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  createSignatureRequest,
  getSignatureStatus,
  signManually,
} from "@/shared/server/actions/signatures";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const PGR_A = "11111111-1111-4111-8111-1111111111d1";
const INSPECTION_A = "11111111-1111-4111-8111-1111111111d2";
const REQ = {
  pgr: "11111111-1111-4111-8111-1111111111d3",
  inspection: "11111111-1111-4111-8111-1111111111d4",
} as const;
const TARGET = { pgr: PGR_A, inspection: INSPECTION_A } as const;

const ctx = (userId: string, role: string): TenantContext => ({
  userId,
  tenantId: "org_a",
  role,
  plan: "pro",
});
const OWNER = ctx(X.owner, "owner");
const C = ctx(X.scoped, "org:member"); // escopo só na empresa A2

(shouldRun ? describe : describe.skip)("assinatura genérica — escopo do alvo", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
  });
  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by)
      values ('org_a', ${X.scoped}, ${X.companyA2}, null, 'safety', ${X.owner})`;
    await admin.unsafe(`
      insert into public.pgr (id, org_id, company_id, work_unit_id)
        values ('${PGR_A}', 'org_a', '${I.companyA}', '${I.workUnitA}');
      insert into public.inspections (id, org_id, type, inspected_at, company_id, category)
        values ('${INSPECTION_A}', 'org_a', 'safety', '2026-07-01', '${I.companyA}', 'safety');
      insert into public.signature_requests
        (id, org_id, target_type, target_id, token_hash, payload, status, expires_at) values
        ('${REQ.pgr}', 'org_a', 'pgr', '${PGR_A}', 'scope-pgr', '{}'::jsonb, 'pending', now() + interval '1 day'),
        ('${REQ.inspection}', 'org_a', 'inspection', '${INSPECTION_A}', 'scope-insp', '{}'::jsonb, 'pending', now() + interval '1 day');
    `);
    mockStaff.mockReset();
  });

  for (const target of ["pgr", "inspection"] as const) {
    it(`${target}: colaborador de outra empresa → NOT_FOUND nos 3 caminhos`, async () => {
      mockStaff.mockResolvedValue(C);
      const notFound = { ok: false, error: { code: "NOT_FOUND" } };
      expect(await getSignatureStatus(REQ[target])).toMatchObject(notFound);
      expect(await signManually(REQ[target], { signerName: "Intruso" })).toMatchObject(
        notFound,
      );
      expect(
        await createSignatureRequest({
          targetType: target,
          targetId: TARGET[target],
          payload: {},
        }),
      ).toMatchObject(notFound);
      const [row] =
        await admin`select status from signature_requests where id = ${REQ[target]}`;
      expect(row.status).toBe("pending");
      const [{ n }] =
        await admin`select count(*)::int as n from signature_requests where target_id = ${TARGET[target]}`;
      expect(n).toBe(1);
    });

    it(`${target}: o dono continua consultando e assinando`, async () => {
      mockStaff.mockResolvedValue(OWNER);
      expect(await getSignatureStatus(REQ[target])).toMatchObject({ ok: true });
      expect(await signManually(REQ[target], { signerName: "Dono" })).toMatchObject({
        ok: true,
      });
    });
  }
});
