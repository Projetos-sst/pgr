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
  requestErgonomicEvaluationFill: jest.fn(),
}));

import { ForbiddenError } from "@/shared/auth/errors";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { requestErgonomicEvaluationFill } from "@/shared/integrations/agents";
import {
  AI_ERGONOMIC_EVALUATION_FILL_KIND,
  type FilledErgonomicEvaluation,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";
import { fillErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ai-ergonomic-evaluation-fill";
import { POST } from "@/app/api/v1/risks/[id]/ergonomic-evaluation-fill/route";
import { FREE_AI_SUGGESTION_MONTHLY_QUOTA } from "@/shared/tenant/plan";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
const mockedModel = jest.mocked(requestErgonomicEvaluationFill);

const asOwner = (tenantId: string) =>
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "free", role: "owner" });

const filled: FilledErgonomicEvaluation = {
  method: "RULA",
  notes: "Rever a altura da bancada.",
  dimensions: [
    {
      dimension: "posture",
      adequacy: "inadequate",
      evidence: "Ruído contínuo",
      note: "Tronco flexionado.",
    },
  ],
};

async function countUsage(admin: ReturnType<typeof postgres>): Promise<number> {
  const [row] = await admin<{ c: number }[]>`
    select count(*)::int as c from public.ai_usage_events
    where org_id = 'org_a' and kind = ${AI_ERGONOMIC_EVALUATION_FILL_KIND}`;
  return row.c;
}

function restRequest() {
  return new NextRequest("http://localhost/api/v1/risks/x/ergonomic-evaluation-fill", {
    method: "POST",
    headers: { "x-dev-tenant": "org_a", "x-dev-role": "owner" },
  });
}

(shouldRun ? describe : describe.skip)(
  "Server Actions — ai-ergonomic-evaluation-fill",
  () => {
    let admin: ReturnType<typeof postgres>;

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });

    afterAll(async () => {
      await admin.end();
      delete process.env.DEV_API_AUTH_BYPASS;
    });

    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin`update public.job_roles set sector = 'Obra', description = 'Assenta tijolos e carrega sacos de cimento' where id = ${PGR_IDS.jobRoleA}`;
      mockedGate.mockReset();
      mockedModel.mockReset();
      asOwner("org_a");
    });

    it("manda risco, GES e funções ao modelo e registra 1 uso", async () => {
      mockedModel.mockResolvedValue(filled);

      const res = await fillErgonomicEvaluationAction(PGR_IDS.riskA);

      expect(res.ok).toBe(true);
      if (res.ok) expect(res.data.evaluation).toEqual(filled);
      expect(mockedModel).toHaveBeenCalledWith({
        risk: expect.objectContaining({
          agentType: "physical",
          description: "Ruído contínuo",
        }),
        ges: expect.objectContaining({ name: "GES A" }),
        roles: [
          {
            title: "Pedreiro",
            sector: "Obra",
            workSchedule: null,
            description: "Assenta tijolos e carrega sacos de cimento",
          },
        ],
      });
      expect(await countUsage(admin)).toBe(1);
    });

    it("tira o inadequado que a IA não sustenta com trecho do próprio risco", async () => {
      mockedModel.mockResolvedValue({
        ...filled,
        dimensions: [{ ...filled.dimensions[0], evidence: "postura inadequada" }],
      });

      const res = await fillErgonomicEvaluationAction(PGR_IDS.riskA);

      expect(res.ok).toBe(true);
      if (res.ok) expect(res.data.evaluation?.dimensions[0].adequacy).toBeNull();
    });

    it("nenhum dado de trabalhador vai para a IA, mesmo com trabalhador no GES", async () => {
      mockedModel.mockResolvedValue(filled);

      await fillErgonomicEvaluationAction(PGR_IDS.riskA);

      const sent = JSON.stringify(mockedModel.mock.calls[0][0]);
      expect(sent).not.toContain("Func A");
      expect(sent).not.toContain("12345678901");
    });

    it("IA sem resposta aproveitável: devolve null e não gasta cota", async () => {
      mockedModel.mockResolvedValue(null);
      const res = await fillErgonomicEvaluationAction(PGR_IDS.riskA);
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.data.evaluation).toBeNull();
      expect(await countUsage(admin)).toBe(0);
    });

    it("risco de outra org → FK_NOT_FOUND, sem chamar a IA nem gastar cota", async () => {
      const res = await fillErgonomicEvaluationAction(PGR_IDS.riskB);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("FK_NOT_FOUND");
      expect(mockedModel).not.toHaveBeenCalled();
      expect(await countUsage(admin)).toBe(0);
    });

    it("cota do plano free estourada → QUOTA_EXCEEDED, sem chamar a IA", async () => {
      await admin.unsafe(
        `insert into public.ai_usage_events (org_id, kind)
       select 'org_a', '${AI_ERGONOMIC_EVALUATION_FILL_KIND}'
       from generate_series(1, ${FREE_AI_SUGGESTION_MONTHLY_QUOTA})`,
      );
      const res = await fillErgonomicEvaluationAction(PGR_IDS.riskA);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("QUOTA_EXCEEDED");
      expect(mockedModel).not.toHaveBeenCalled();
    });

    it("não grava avaliação nenhuma: o preenchimento só volta para a revisão", async () => {
      mockedModel.mockResolvedValue(filled);
      await fillErgonomicEvaluationAction(PGR_IDS.riskA);
      const [row] = await admin<{ c: number }[]>`
      select count(*)::int as c from public.ergonomic_evaluations where risk_id = ${PGR_IDS.riskA}`;
      expect(row.c).toBe(0);
    });

    it("papel client → FORBIDDEN, sem chamar a IA", async () => {
      mockedGate.mockRejectedValue(new ForbiddenError());
      const res = await fillErgonomicEvaluationAction(PGR_IDS.riskA);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("FORBIDDEN");
      expect(mockedModel).not.toHaveBeenCalled();
    });

    it("REST POST devolve o mesmo corpo da Server Action", async () => {
      mockedModel.mockResolvedValue(filled);
      const res = await POST(restRequest(), {
        params: Promise.resolve({ id: PGR_IDS.riskA }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ evaluation: filled });
    });

    it("REST: risco de outra org → 422 FK_NOT_FOUND sem chamar a IA", async () => {
      const res = await POST(restRequest(), {
        params: Promise.resolve({ id: PGR_IDS.riskB }),
      });
      expect(res.status).toBe(422);
      expect(mockedModel).not.toHaveBeenCalled();
    });
  },
);
