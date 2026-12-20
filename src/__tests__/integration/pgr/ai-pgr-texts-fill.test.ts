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
  requestPgrTextsFill: jest.fn(),
}));

import { ForbiddenError } from "@/shared/auth/errors";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { requestPgrTextsFill } from "@/shared/integrations/agents";
import {
  AI_PGR_TEXTS_FILL_KIND,
  type FilledPgrTexts,
} from "@/shared/domains/pgr/ai-pgr-texts-fill";
import { fillPgrTextsAction } from "@/shared/server/actions/pgr/ai-pgr-texts-fill";
import { POST } from "@/app/api/v1/pgr/[id]/texts-fill/route";
import { FREE_AI_SUGGESTION_MONTHLY_QUOTA } from "@/shared/tenant/plan";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
const mockedModel = jest.mocked(requestPgrTextsFill);

const asOwner = (tenantId: string) =>
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "free", role: "owner" });

const filled: FilledPgrTexts = {
  introduction: "{empresa}, do ramo da construção civil, apresenta o PGR.",
  objectiveScope: "O PGR é implementado na obra.",
};

async function countUsage(admin: ReturnType<typeof postgres>): Promise<number> {
  const [row] = await admin<{ c: number }[]>`
    select count(*)::int as c from public.ai_usage_events
    where org_id = 'org_a' and kind = ${AI_PGR_TEXTS_FILL_KIND}`;
  return row.c;
}

function restRequest() {
  return new NextRequest("http://localhost/api/v1/pgr/x/texts-fill", {
    method: "POST",
    headers: { "x-dev-tenant": "org_a", "x-dev-role": "owner" },
  });
}

(shouldRun ? describe : describe.skip)("Server Actions — ai-pgr-texts-fill", () => {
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
    await admin`update public.companies set main_activity = 'Construção de edifícios', cnae = '4120-4/00', risk_grade = 3 where id = ${PGR_IDS.companyA}`;
    await admin`update public.work_units set type = 'site', description = 'Obra residencial' where id = ${PGR_IDS.workUnitA}`;
    await admin`update public.ges set process_description = 'Alvenaria e acabamento' where id = ${PGR_IDS.gesA}`;
    mockedGate.mockReset();
    mockedModel.mockReset();
    asOwner("org_a");
  });

  it("manda atividade, unidade, GES e funções do PGR ao modelo e registra 1 uso", async () => {
    mockedModel.mockResolvedValue(filled);

    const res = await fillPgrTextsAction(PGR_IDS.pgrA);

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.texts).toEqual(filled);
    expect(mockedModel).toHaveBeenCalledWith({
      company: {
        mainActivity: "Construção de edifícios",
        cnae: "4120-4/00",
        riskGrade: 3,
      },
      workUnit: { type: "site", description: "Obra residencial" },
      ges: [{ name: "GES A", processDescription: "Alvenaria e acabamento" }],
      roles: ["Pedreiro"],
    });
    expect(await countUsage(admin)).toBe(1);
  });

  it("unidade sem tipo cadastrado ainda manda a descrição da unidade", async () => {
    await admin`update public.work_units set type = null where id = ${PGR_IDS.workUnitA}`;
    mockedModel.mockResolvedValue(filled);

    await fillPgrTextsAction(PGR_IDS.pgrA);

    expect(mockedModel).toHaveBeenCalledWith(
      expect.objectContaining({
        workUnit: { type: null, description: "Obra residencial" },
      }),
    );
  });

  it("nome, CNPJ da empresa e dado de trabalhador não vão para a IA", async () => {
    mockedModel.mockResolvedValue(filled);

    await fillPgrTextsAction(PGR_IDS.pgrA);

    const sent = JSON.stringify(mockedModel.mock.calls[0][0]);
    expect(sent).not.toContain("A Ltda");
    expect(sent).not.toContain("11222333000181");
    expect(sent).not.toContain("Func A");
    expect(sent).not.toContain("12345678901");
  });

  it("IA sem resposta aproveitável: devolve null e não gasta cota", async () => {
    mockedModel.mockResolvedValue(null);
    const res = await fillPgrTextsAction(PGR_IDS.pgrA);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.texts).toBeNull();
    expect(await countUsage(admin)).toBe(0);
  });

  it("PGR de outra org → FK_NOT_FOUND, sem chamar a IA nem gastar cota", async () => {
    const res = await fillPgrTextsAction(PGR_IDS.pgrB);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FK_NOT_FOUND");
    expect(mockedModel).not.toHaveBeenCalled();
    expect(await countUsage(admin)).toBe(0);
  });

  it("cota do plano free estourada → QUOTA_EXCEEDED, sem chamar a IA", async () => {
    await admin.unsafe(
      `insert into public.ai_usage_events (org_id, kind)
       select 'org_a', '${AI_PGR_TEXTS_FILL_KIND}'
       from generate_series(1, ${FREE_AI_SUGGESTION_MONTHLY_QUOTA})`,
    );
    const res = await fillPgrTextsAction(PGR_IDS.pgrA);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("QUOTA_EXCEEDED");
    expect(mockedModel).not.toHaveBeenCalled();
  });

  it("não grava versão de texto: o preenchimento só volta para a revisão", async () => {
    mockedModel.mockResolvedValue(filled);
    await fillPgrTextsAction(PGR_IDS.pgrA);
    const [row] = await admin<{ c: number }[]>`
      select count(*)::int as c from public.pgr_docx_text_versions where pgr_id = ${PGR_IDS.pgrA}`;
    expect(row.c).toBe(0);
  });

  it("papel client → FORBIDDEN, sem chamar a IA", async () => {
    mockedGate.mockRejectedValue(new ForbiddenError());
    const res = await fillPgrTextsAction(PGR_IDS.pgrA);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FORBIDDEN");
    expect(mockedModel).not.toHaveBeenCalled();
  });

  it("REST POST devolve o mesmo corpo da Server Action", async () => {
    mockedModel.mockResolvedValue(filled);
    const res = await POST(restRequest(), {
      params: Promise.resolve({ id: PGR_IDS.pgrA }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ texts: filled });
  });

  it("REST: PGR de outra org → 422 FK_NOT_FOUND sem chamar a IA", async () => {
    const res = await POST(restRequest(), {
      params: Promise.resolve({ id: PGR_IDS.pgrB }),
    });
    expect(res.status).toBe(422);
    expect(mockedModel).not.toHaveBeenCalled();
  });
});
