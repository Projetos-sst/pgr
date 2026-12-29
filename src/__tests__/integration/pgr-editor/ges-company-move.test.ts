/**
 * Auditoria final (NOB-110): a empresa de um GES não pode mudar depois que ele entrou num PGR,
 * recebeu funções ou tem funcionários lotados. Sem esta trava, a edição do GES (Server Action e
 * PUT /api/v1/ges/{id}) levava o GES para outra empresa e o PGR da empresa de origem passava a
 * exibir GES, riscos e funções de outra empresa — o mesmo estado que a 0135 recusa no vínculo.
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
import { updateGesAction } from "@/shared/server/actions/pgr/ges";

import { adminClient, appRuntimeClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

const companyA2 = "aaaaaaaa-0000-4000-8000-000000000102";
const unitA2 = "aaaaaaaa-0000-4000-8000-000000000112";
const freeGes = "aaaaaaaa-0000-4000-8000-000000000122";

(shouldRun ? describe : describe.skip)("GES — troca de empresa", () => {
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
    mockedGate.mockResolvedValue({
      userId: "u",
      tenantId: "org_a",
      plan: "free",
      role: "owner",
    });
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
  });

  it("GES vinculado a PGR não muda de empresa (VALIDATION) e o vínculo continua coerente", async () => {
    // Seed: gesA (empresa A) está no pgrA (empresa A), tem função e funcionário lotado.
    const result = await updateGesAction(PGR_IDS.gesA, {
      companyId: companyA2,
      workUnitId: unitA2,
      name: "GES A movido",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VALIDATION");

    const [row] =
      await admin`SELECT company_id FROM public.ges WHERE id = ${PGR_IDS.gesA}`;
    expect(row.company_id).toBe(PGR_IDS.companyA);
    const mismatched = await admin`
      SELECT 1 FROM public.pgr_ges pg
        JOIN public.pgr p ON p.id = pg.pgr_id
        JOIN public.ges g ON g.id = pg.ges_id
       WHERE g.company_id IS DISTINCT FROM p.company_id
    `;
    expect(mismatched).toHaveLength(0);
  });

  it("GES só com funcionário lotado também não muda de empresa", async () => {
    await admin`DELETE FROM public.pgr_ges WHERE ges_id = ${PGR_IDS.gesA}`;
    await admin`DELETE FROM public.ges_job_roles WHERE ges_id = ${PGR_IDS.gesA}`;
    const result = await updateGesAction(PGR_IDS.gesA, {
      companyId: companyA2,
      workUnitId: unitA2,
      name: "GES A movido",
    });
    expect(!result.ok && result.error.code).toBe("VALIDATION");
  });

  it("GES sem vínculos continua podendo trocar de empresa (correção de cadastro)", async () => {
    await admin`
      INSERT INTO public.ges (id, org_id, company_id, work_unit_id, name)
      VALUES (${freeGes}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, 'GES solto')
    `;
    const result = await updateGesAction(freeGes, {
      companyId: companyA2,
      workUnitId: unitA2,
      name: "GES solto",
    });
    expect(result.ok).toBe(true);
    const [row] = await admin`SELECT company_id FROM public.ges WHERE id = ${freeGes}`;
    expect(row.company_id).toBe(companyA2);
  });

  it("edição sem trocar de empresa segue normal para GES vinculado", async () => {
    const result = await updateGesAction(PGR_IDS.gesA, {
      companyId: PGR_IDS.companyA,
      workUnitId: PGR_IDS.workUnitA,
      name: "GES A renomeado",
    });
    expect(result.ok).toBe(true);
  });

  it("0136: UPDATE direto de company_id de GES em PGR é recusado no banco (app_runtime e owner)", async () => {
    const runtime = appRuntimeClient();
    try {
      await expect(
        runtime.begin(async (tx) => {
          await tx`SELECT set_config('app.current_org', 'org_a', true)`;
          await tx`
            UPDATE public.ges SET company_id = ${companyA2}, work_unit_id = ${unitA2}
             WHERE id = ${PGR_IDS.gesA}
          `;
        }),
      ).rejects.toMatchObject({ code: "23514" });
    } finally {
      await runtime.end({ timeout: 5 });
    }
    await expect(
      admin`
        UPDATE public.ges SET company_id = ${companyA2}, work_unit_id = ${unitA2}
         WHERE id = ${PGR_IDS.gesA}
      `,
    ).rejects.toMatchObject({ code: "23514" });
    const [row] =
      await admin`SELECT company_id FROM public.ges WHERE id = ${PGR_IDS.gesA}`;
    expect(row.company_id).toBe(PGR_IDS.companyA);
  });

  it("0136: UPDATE direto de company_id de GES sem vínculo em PGR é aceito", async () => {
    await admin`
      INSERT INTO public.ges (id, org_id, company_id, work_unit_id, name)
      VALUES (${freeGes}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, 'GES solto')
    `;
    const runtime = appRuntimeClient();
    try {
      await runtime.begin(async (tx) => {
        await tx`SELECT set_config('app.current_org', 'org_a', true)`;
        await tx`
          UPDATE public.ges SET company_id = ${companyA2}, work_unit_id = ${unitA2}
           WHERE id = ${freeGes}
        `;
      });
    } finally {
      await runtime.end({ timeout: 5 });
    }
    const [row] = await admin`SELECT company_id FROM public.ges WHERE id = ${freeGes}`;
    expect(row.company_id).toBe(companyA2);
  });

  it("0136: soft_delete_ges recusa GES com conteúdo de PGR quando o serviço PGR está desligado", async () => {
    await admin`
      UPDATE public.company_modules SET enabled = false
       WHERE org_id = 'org_a' AND company_id = ${PGR_IDS.companyA} AND module = 'pgr'
    `;
    await admin`
      INSERT INTO public.ges (id, org_id, company_id, work_unit_id, name)
      VALUES (${freeGes}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, 'GES só Medicina')
    `;
    const runtime = appRuntimeClient();
    try {
      const res = await runtime.begin(async (tx) => {
        await tx`SELECT set_config('app.current_org', 'org_a', true)`;
        const [withPgr] = await tx`
          SELECT public.soft_delete_ges('org_a', ${PGR_IDS.gesA}::uuid) AS deleted
        `;
        const [withoutPgr] = await tx`
          SELECT public.soft_delete_ges('org_a', ${freeGes}::uuid) AS deleted
        `;
        return { withPgr: withPgr.deleted, withoutPgr: withoutPgr.deleted };
      });
      // GES com risco e vínculo em PGR: recusado; GES sem conteúdo de PGR: excluível.
      expect(res).toEqual({ withPgr: false, withoutPgr: true });
    } finally {
      await runtime.end({ timeout: 5 });
    }
    const [ges] =
      await admin`SELECT deleted_at FROM public.ges WHERE id = ${PGR_IDS.gesA}`;
    const [risk] =
      await admin`SELECT deleted_at FROM public.risks WHERE id = ${PGR_IDS.riskA}`;
    expect(ges.deleted_at).toBeNull();
    expect(risk.deleted_at).toBeNull();
  });
});
