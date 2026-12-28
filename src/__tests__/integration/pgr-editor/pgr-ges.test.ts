/**
 * Integração das Server Actions de vínculo PGR↔GES contra Postgres efêmero.
 * Mocka o gate de papel, a URL do banco (app runtime → efêmero) e next/cache.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  requireOfficeStaff: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { ForbiddenError } from "@/shared/auth/errors";
import {
  listPgrGesAction,
  addGesToPgrAction,
  removeGesFromPgrAction,
} from "@/shared/server/actions/pgr/pgr-ges";

import { adminClient, appRuntimeClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;
function asOwner(tenantId: string) {
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "free", role: "owner" });
}
const RANDOM_UUID = "99999999-9999-9999-9999-999999999999";

(shouldRun ? describe : describe.skip)("Server Actions — pgr_ges", () => {
  let admin: ReturnType<typeof postgres>;
  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
  });
  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    mockedGate.mockReset();
    asOwner("org_a");
  });

  it("list retorna os GES vinculados ao PGR (seed = 1: gesA)", async () => {
    const result = await listPgrGesAction(PGR_IDS.pgrA);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toHaveLength(1);
      expect(result.data[0].gesId).toBe(PGR_IDS.gesA);
    }
  });

  it("add de GES já vinculado → DUPLICATE (UNIQUE)", async () => {
    const result = await addGesToPgrAction(PGR_IDS.pgrA, { gesId: PGR_IDS.gesA });
    expect(!result.ok && result.error.code).toBe("DUPLICATE");
  });

  it("add de GES de outro tenant → FK_NOT_FOUND", async () => {
    const result = await addGesToPgrAction(PGR_IDS.pgrA, { gesId: PGR_IDS.gesB });
    expect(!result.ok && result.error.code).toBe("FK_NOT_FOUND");
  });

  it("remove o vínculo e re-adiciona (libera o par)", async () => {
    const del = await removeGesFromPgrAction(PGR_IDS.pgrA, PGR_IDS.gesA);
    expect(del.ok).toBe(true);
    const after = await listPgrGesAction(PGR_IDS.pgrA);
    expect(after.ok && after.data).toHaveLength(0);
    const readd = await addGesToPgrAction(PGR_IDS.pgrA, { gesId: PGR_IDS.gesA });
    expect(readd.ok).toBe(true);
  });

  it("remove de vínculo inexistente → NOT_FOUND", async () => {
    const del = await removeGesFromPgrAction(PGR_IDS.pgrA, RANDOM_UUID);
    expect(!del.ok && del.error.code).toBe("NOT_FOUND");
  });

  it("PGR inexistente/cross-tenant → NOT_FOUND (list/add)", async () => {
    const list = await listPgrGesAction(PGR_IDS.pgrB); // pgrB é de org_b
    expect(!list.ok && list.error.code).toBe("NOT_FOUND");
    const add = await addGesToPgrAction(PGR_IDS.pgrB, { gesId: PGR_IDS.gesA });
    expect(!add.ok && add.error.code).toBe("NOT_FOUND");
  });

  it("gesId inválido (não-UUID) → VALIDATION", async () => {
    const result = await addGesToPgrAction(PGR_IDS.pgrA, { gesId: "abc" });
    expect(!result.ok && result.error.code).toBe("VALIDATION");
  });

  it("papel client → FORBIDDEN", async () => {
    mockedGate.mockReset();
    mockedGate.mockRejectedValue(new ForbiddenError());
    const result = await listPgrGesAction(PGR_IDS.pgrA);
    expect(!result.ok && result.error.code).toBe("FORBIDDEN");
  });

  it("add de GES de outra empresa do mesmo escritório → VALIDATION (app) + bloqueio no banco (RLS e trigger)", async () => {
    const companyA2 = "aaaaaaaa-0000-4000-8000-000000000002";
    const unitA2 = "aaaaaaaa-0000-4000-8000-000000000012";
    const gesA2 = "aaaaaaaa-0000-4000-8000-000000000022";
    await admin`
      INSERT INTO public.companies (id, org_id, razao_social, cnpj, risk_grade)
      VALUES (${companyA2}, 'org_a', 'Outra Empresa A2', '22333444000188', 2)
    `;
    await admin`
      INSERT INTO public.work_units (id, org_id, company_id, name, description)
      VALUES (${unitA2}, 'org_a', ${companyA2}, 'Unidade A2', 'desc')
    `;
    await admin`
      INSERT INTO public.company_modules (org_id, company_id, module, enabled)
      VALUES ('org_a', ${companyA2}, 'pgr', true)
      ON CONFLICT (org_id, company_id, module) DO UPDATE SET enabled = true
    `;
    await admin`
      INSERT INTO public.ges (id, org_id, company_id, work_unit_id, name)
      VALUES (${gesA2}, 'org_a', ${companyA2}, ${unitA2}, 'GES Empresa A2')
    `;

    // 1. Camada de aplicação (Server Action / repositório) recusa com VALIDATION
    const actionRes = await addGesToPgrAction(PGR_IDS.pgrA, { gesId: gesA2 });
    expect(actionRes.ok).toBe(false);
    if (!actionRes.ok) {
      expect(actionRes.error.code).toBe("VALIDATION");
    }

    // 2. SQL direto como app_runtime recusa no banco (trigger BEFORE INSERT → 23514 / RLS → 42501)
    const runtime = appRuntimeClient();
    try {
      await expect(
        runtime.begin(async (tx) => {
          await tx`SELECT set_config('app.current_org', 'org_a', true)`;
          await tx`
            INSERT INTO public.pgr_ges (org_id, pgr_id, ges_id)
            VALUES ('org_a', ${PGR_IDS.pgrA}, ${gesA2})
          `;
        }),
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await runtime.end({ timeout: 5 });
    }

    // 3. SQL direto como owner recusa pelo trigger (23514)
    await expect(
      admin`
        INSERT INTO public.pgr_ges (org_id, pgr_id, ges_id)
        VALUES ('org_a', ${PGR_IDS.pgrA}, ${gesA2})
      `,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("soft_delete_risk e soft_delete_ges respeitam escopo do ator e tenant vazio em SQL direto (app_runtime)", async () => {
    const companyA2 = "aaaaaaaa-0000-4000-8000-000000000003";
    const unitA2 = "aaaaaaaa-0000-4000-8000-000000000013";
    const gesA2 = "aaaaaaaa-0000-4000-8000-000000000023";
    const riskA2 = "aaaaaaaa-0000-4000-8000-000000000033";
    await admin`
      INSERT INTO public.companies (id, org_id, razao_social, cnpj, risk_grade)
      VALUES (${companyA2}, 'org_a', 'Empresa Fora Escopo', '33444555000177', 2)
    `;
    await admin`
      INSERT INTO public.work_units (id, org_id, company_id, name, description)
      VALUES (${unitA2}, 'org_a', ${companyA2}, 'Unidade Fora Escopo', 'desc')
    `;
    await admin`
      INSERT INTO public.company_modules (org_id, company_id, module, enabled)
      VALUES ('org_a', ${companyA2}, 'pgr', true)
      ON CONFLICT (org_id, company_id, module) DO UPDATE SET enabled = true
    `;
    await admin`
      INSERT INTO public.ges (id, org_id, company_id, work_unit_id, name)
      VALUES (${gesA2}, 'org_a', ${companyA2}, ${unitA2}, 'GES Fora Escopo')
    `;
    await admin`
      INSERT INTO public.risks (id, org_id, ges_id, agent_type, description)
      VALUES (${riskA2}, 'org_a', ${gesA2}, 'physical', 'Ruído fora do escopo')
    `;
    await admin`
      INSERT INTO public.users (id, email)
      VALUES ('user_restricted_a', 'restricted-a@example.test')
      ON CONFLICT (id) DO NOTHING
    `;
    await admin`
      INSERT INTO public.org_memberships (org_id, user_id, role)
      VALUES ('org_a', 'user_restricted_a', 'collaborator')
      ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'collaborator'
    `;
    await admin`
      INSERT INTO public.member_access_scopes (org_id, user_id, company_id, area, granted_by)
      VALUES ('org_a', 'user_restricted_a', ${PGR_IDS.companyA}, 'safety', 'user_restricted_a')
    `;

    const runtime = appRuntimeClient();
    try {
      // Sem tenant: deve recusar
      const [noTenantRisk] = await runtime`
        SELECT public.soft_delete_risk('', ${riskA2}::uuid) AS deleted
      `;
      expect(noTenantRisk.deleted).toBe(false);

      // Colaborador restrito à companyA tentando deletar risco e GES da companyA2
      const res = await runtime.begin(async (tx) => {
        await tx`SELECT set_config('app.current_org', 'org_a', true)`;
        await tx`SELECT set_config('app.current_actor', 'user_restricted_a', true)`;
        const [r] = await tx`
          SELECT public.soft_delete_risk('org_a', ${riskA2}::uuid) AS deleted
        `;
        const [g] = await tx`
          SELECT public.soft_delete_ges('org_a', ${gesA2}::uuid) AS deleted
        `;
        return { riskDeleted: r.deleted, gesDeleted: g.deleted };
      });
      expect(res.riskDeleted).toBe(false);
      expect(res.gesDeleted).toBe(false);
    } finally {
      await runtime.end({ timeout: 5 });
    }

    // Confirma no banco que risco e GES permanecem intactos
    const [riskCheck] =
      await admin`SELECT deleted_at FROM public.risks WHERE id = ${riskA2}`;
    const [gesCheck] = await admin`SELECT deleted_at FROM public.ges WHERE id = ${gesA2}`;
    expect(riskCheck.deleted_at).toBeNull();
    expect(gesCheck.deleted_at).toBeNull();
  });
});
