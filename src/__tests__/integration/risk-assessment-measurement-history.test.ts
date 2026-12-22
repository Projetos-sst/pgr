import postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  requireOfficeStaff: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import {
  createRiskAssessmentAction,
  getCurrentRiskAssessmentAction,
  listRiskAssessmentsAction,
} from "@/shared/server/actions/pgr/risk-assessments";
import { getPgrConsolidatedAction } from "@/shared/server/actions/pgr/pgr-consolidated";
import type { RiskAssessmentInput } from "@/shared/domains/pgr/risk-assessment";

import { adminClient, applyMigrations } from "./_helpers/db";
import { seedPgrBase, PGR_IDS } from "./_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

const QUALITATIVE_DATE = "2026-12-01";

function qualitativeInput(assessedAt: string): RiskAssessmentInput {
  return {
    criterion: "qualitative",
    probability: 3,
    severity: 3,
    uncertaintyDegree: 0,
    assessedAt,
    toleranceLimit: "",
    evaluationMethod: "",
    measuredValue: "",
    measuredUnit: "",
    toleranceLimitValue: "",
    nr09Conclusion: "",
  };
}

function measurementInput(assessedAt: string): RiskAssessmentInput {
  return {
    criterion: "quantitative",
    probability: 3,
    severity: 3,
    uncertaintyDegree: 0,
    assessedAt,
    toleranceLimit: "NR-15 Anexo 1 — 85 dB(A) para 8h",
    evaluationMethod: "NHO-01 (ruído)",
    measuredValue: "90",
    measuredUnit: "db_a",
    toleranceLimitValue: "85",
    nr09Conclusion: "above_limit",
  };
}

(shouldRun ? describe : describe.skip)(
  "Lançar medição — histórico de avaliações e visão consolidada",
  () => {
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
    });

    it("a medição quantitativa mantém a qualitativa no histórico e vira a vigente", async () => {
      const qualitative = await createRiskAssessmentAction(
        PGR_IDS.riskA,
        qualitativeInput(QUALITATIVE_DATE),
      );
      expect(qualitative.ok).toBe(true);
      if (!qualitative.ok) return;

      const measurement = await createRiskAssessmentAction(
        PGR_IDS.riskA,
        measurementInput("2026-12-10"),
      );
      expect(measurement.ok).toBe(true);
      if (!measurement.ok) return;

      const list = await listRiskAssessmentsAction(PGR_IDS.riskA, {});
      expect(list.ok).toBe(true);
      if (!list.ok) return;
      const ids = list.data.rows.map((row) => row.id);
      expect(ids).toContain(qualitative.data.id);
      expect(ids).toContain(measurement.data.id);

      const current = await getCurrentRiskAssessmentAction(PGR_IDS.riskA);
      expect(current.ok && current.data?.id).toBe(measurement.data.id);
    });

    it("com a mesma data nas duas, a vigente é a criada por último", async () => {
      const first = await createRiskAssessmentAction(
        PGR_IDS.riskA,
        qualitativeInput(QUALITATIVE_DATE),
      );
      const second = await createRiskAssessmentAction(
        PGR_IDS.riskA,
        measurementInput(QUALITATIVE_DATE),
      );
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) return;

      const current = await getCurrentRiskAssessmentAction(PGR_IDS.riskA);
      expect(current.ok && current.data?.id).toBe(second.data.id);
      expect(current.ok && current.data?.criterion).toBe("quantitative");
    });

    it("a visão consolidada do PGR traz valor, unidade, limite e conclusão", async () => {
      await createRiskAssessmentAction(PGR_IDS.riskA, qualitativeInput(QUALITATIVE_DATE));
      await createRiskAssessmentAction(PGR_IDS.riskA, measurementInput("2026-12-10"));

      const consolidated = await getPgrConsolidatedAction(PGR_IDS.pgrA);
      expect(consolidated.ok).toBe(true);
      if (!consolidated.ok) return;

      const risk = consolidated.data.ges
        .flatMap((ges) => ges.risks)
        .find((item) => item.id === PGR_IDS.riskA);
      expect(Number(risk?.assessment?.measuredValue)).toBe(90);
      expect(risk?.assessment?.measuredUnit).toBe("db_a");
      expect(Number(risk?.assessment?.toleranceLimitValue)).toBe(85);
      expect(risk?.assessment?.nr09Conclusion).toBe("above_limit");
    });

    it("avaliação sem providência imediata não ganha chaves novas (hash de PGR aprovado não muda)", async () => {
      await createRiskAssessmentAction(PGR_IDS.riskA, qualitativeInput(QUALITATIVE_DATE));

      const consolidated = await getPgrConsolidatedAction(PGR_IDS.pgrA);
      expect(consolidated.ok).toBe(true);
      if (!consolidated.ok) return;

      const risk = consolidated.data.ges
        .flatMap((ges) => ges.risks)
        .find((item) => item.id === PGR_IDS.riskA);
      expect(risk?.assessment).toBeTruthy();
      expect(risk?.assessment).not.toHaveProperty("immediateAction");
      expect(risk?.assessment).not.toHaveProperty("immediateActionDescription");
    });
  },
);
