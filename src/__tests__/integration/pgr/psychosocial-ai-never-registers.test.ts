import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  requireOfficeStaff: jest.fn(),
}));
jest.mock("@/shared/integrations/agents", () => ({
  requestRiskSuggestions: jest.fn(),
  requestRiskFill: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { getPgrReadinessAction } from "@/shared/server/actions/pgr/pgr-readiness";
import { acceptSuggestedRisks } from "@/shared/server/actions/pgr/ai-risk-suggestion";
import type { SuggestedRisk } from "@/shared/domains/pgr/ai-risk-suggestion";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

const WITHOUT_PSYCHOSOCIAL: SuggestedRisk[] = [
  { agentType: "physical", description: "IA Ruído contínuo" },
  { agentType: "chemical", description: "IA Poeira de sílica", sources: "Lixadeira" },
];

(shouldRun ? describe : describe.skip)(
  "IA nunca registra psicossocial como não identificado",
  () => {
    let admin: ReturnType<typeof postgres>;

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
    });

    afterAll(async () => {
      await admin.end();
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

    it("aceitar sugestões sem risco psicossocial não grava registro e deixa a pendência aberta", async () => {
      const accepted = await acceptSuggestedRisks(PGR_IDS.gesA, {
        suggestions: WITHOUT_PSYCHOSOCIAL,
      });
      expect(accepted.ok).toBe(true);

      const [{ c }] = await admin<{ c: number }[]>`
        select count(*)::int as c from public.pgr_ges_psychosocial_evaluations`;
      expect(c).toBe(0);

      const readiness = await getPgrReadinessAction(PGR_IDS.pgrA);
      expect(readiness.ok).toBe(true);
      if (!readiness.ok) return;
      expect(readiness.data.issues).toContainEqual(
        expect.objectContaining({
          code: "psychosocial_evaluation_missing",
          severity: "blocking",
          context: "GES A",
        }),
      );
    });
  },
);
