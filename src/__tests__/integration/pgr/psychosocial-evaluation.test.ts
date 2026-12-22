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
import {
  DELETE,
  GET,
  PUT,
} from "@/app/api/v1/pgr/[id]/ges/[gesId]/psychosocial-evaluation/route";
import { getPgrConsolidatedAction } from "@/shared/server/actions/pgr/pgr-consolidated";
import {
  addGesToPgrAction,
  removeGesFromPgrAction,
} from "@/shared/server/actions/pgr/pgr-ges";
import { getPgrReadinessAction } from "@/shared/server/actions/pgr/pgr-readiness";
import {
  getPsychosocialEvaluationAction,
  removePsychosocialEvaluationAction,
  savePsychosocialEvaluationAction,
} from "@/shared/server/actions/pgr/psychosocial-evaluation";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

type Actor = {
  tenantId: string;
  userId: string;
  role: "owner" | "collaborator" | "client";
};
const staffA: Actor = {
  tenantId: "org_a",
  userId: "session-user-a",
  role: "collaborator",
};
const ownerB: Actor = { tenantId: "org_b", userId: "session-user-b", role: "owner" };

const GES_OTHER_PGR = "11111111-1111-4111-8111-1111111111f1";
const WORK_UNIT_OTHER = "11111111-1111-4111-8111-1111111111f2";
const CAMPAIGN_SAME_UNIT = "11111111-1111-4111-8111-1111111111f3";
const CAMPAIGN_OTHER_UNIT = "11111111-1111-4111-8111-1111111111f4";

const BODY = {
  justification: "Trabalhadores ouvidos em reunião, sem relato de fatores.",
  listeningMethod: "meeting",
  confirmedBy: "Pessoa Fictícia, técnica de segurança",
  confirmedOn: "2026-03-10",
};
const CAMPAIGN_BODY = {
  ...BODY,
  listeningMethod: "campaign",
  campaignId: CAMPAIGN_SAME_UNIT,
};

const req = (actor: Actor, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/pgr/x/ges/y/psychosocial-evaluation", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": actor.tenantId,
      "x-dev-user": actor.userId,
      "x-dev-role": actor.role,
    },
  });
const params = (id: string, gesId: string) => ({
  params: Promise.resolve({ id, gesId }),
});

(enabled ? describe : describe.skip)("avaliação psicossocial por GES do PGR", () => {
  let admin: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
  });

  afterAll(async () => {
    process.env = originalEnv;
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await seedPgrBase(admin);
    await admin.unsafe(`
      insert into public.ges (id, org_id, company_id, work_unit_id, name) values
        ('${GES_OTHER_PGR}','org_a','${I.companyA}','${I.workUnitA}','GES fora do PGR');
      insert into public.work_units (id, org_id, company_id, name, description) values
        ('${WORK_UNIT_OTHER}','org_a','${I.companyA}','WU outra','desc');
      insert into public.psychosocial_campaigns
        (id, org_id, company_id, work_unit_id, name, status, public_token, starts_at, ends_at) values
        ('${CAMPAIGN_SAME_UNIT}','org_a','${I.companyA}','${I.workUnitA}','Clima 2026','closed','tok-same','2026-01-01','2026-03-31'),
        ('${CAMPAIGN_OTHER_UNIT}','org_a','${I.companyA}','${WORK_UNIT_OTHER}','Clima outra unidade','closed','tok-other','2026-01-01','2026-03-31');
    `);
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    mockedGate.mockReset();
    mockedGate.mockResolvedValue({ ...staffA, plan: "free" });
  });

  const rows = () =>
    admin<
      { recorded_by: string; campaign_id: string | null; listening_method: string }[]
    >`
      select recorded_by, campaign_id, listening_method::text from public.pgr_ges_psychosocial_evaluations`;

  describe("REST", () => {
    it("PUT recusa não identificados (422) quando o GES já tem risco psicossocial no inventário", async () => {
      await admin`update public.risks set agent_type = 'psychosocial' where id = ${I.riskA}`;
      const res = await PUT(req(staffA, "PUT", BODY), params(I.pgrA, I.gesA));
      expect(res.status).toBe(422);
      expect(await rows()).toHaveLength(0);
      const action = await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY);
      expect(action).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    });

    it("PUT cria (200) e substitui (200) com um único registro; GET devolve; DELETE (204) apaga", async () => {
      const created = await PUT(req(staffA, "PUT", BODY), params(I.pgrA, I.gesA));
      expect(created.status).toBe(200);
      expect(await created.json()).toMatchObject({
        outcome: "not_identified",
        listeningMethod: "meeting",
        confirmedOn: "2026-03-10",
        recordedBy: "session-user-a",
      });

      const replaced = await PUT(
        req(staffA, "PUT", {
          ...BODY,
          justification: "Segunda conversa com a equipe do GES.",
        }),
        params(I.pgrA, I.gesA),
      );
      expect(replaced.status).toBe(200);
      expect(await rows()).toHaveLength(1);

      const read = await GET(req(staffA), params(I.pgrA, I.gesA));
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({
        justification: "Segunda conversa com a equipe do GES.",
      });

      const removed = await DELETE(req(staffA, "DELETE"), params(I.pgrA, I.gesA));
      expect(removed.status).toBe(204);
      expect(await rows()).toHaveLength(0);
      const after = await GET(req(staffA), params(I.pgrA, I.gesA));
      expect(after.status).toBe(200);
      expect(await after.json()).toBeNull();
    });

    it("recorded_by vem da sessão; autoria enviada pelo cliente é recusada (422)", async () => {
      const forged = await PUT(
        req(staffA, "PUT", { ...BODY, recordedBy: "outra-pessoa" }),
        params(I.pgrA, I.gesA),
      );
      expect(forged.status).toBe(422);
      expect(await rows()).toHaveLength(0);
      await PUT(req(staffA, "PUT", BODY), params(I.pgrA, I.gesA));
      expect((await rows())[0].recorded_by).toBe("session-user-a");
    });

    it("corpo inválido → 422 (justificativa curta, campanha ausente, data futura)", async () => {
      const short = await PUT(
        req(staffA, "PUT", { ...BODY, justification: "curta" }),
        params(I.pgrA, I.gesA),
      );
      expect(short.status).toBe(422);
      expect((await short.json()).error.fields.justification).toContain("mínimo de 20");
      const noCampaign = await PUT(
        req(staffA, "PUT", { ...BODY, listeningMethod: "campaign" }),
        params(I.pgrA, I.gesA),
      );
      expect(noCampaign.status).toBe(422);
      const future = await PUT(
        req(staffA, "PUT", { ...BODY, confirmedOn: "2999-01-01" }),
        params(I.pgrA, I.gesA),
      );
      expect(future.status).toBe(422);
    });

    it("GES de outro PGR → 404 em GET, PUT e DELETE; GES de outro tenant → 404", async () => {
      for (const gesId of [GES_OTHER_PGR, I.gesB]) {
        expect((await GET(req(staffA), params(I.pgrA, gesId))).status).toBe(404);
        expect((await PUT(req(staffA, "PUT", BODY), params(I.pgrA, gesId))).status).toBe(
          404,
        );
        expect((await DELETE(req(staffA, "DELETE"), params(I.pgrA, gesId))).status).toBe(
          404,
        );
      }
      expect(await rows()).toHaveLength(0);
    });

    it("campanha da mesma unidade do GES é aceita; de outra unidade → 422 no campo campaignId", async () => {
      const ok = await PUT(req(staffA, "PUT", CAMPAIGN_BODY), params(I.pgrA, I.gesA));
      expect(ok.status).toBe(200);
      expect(await ok.json()).toMatchObject({
        campaignId: CAMPAIGN_SAME_UNIT,
        campaignName: "Clima 2026",
      });
      const wrong = await PUT(
        req(staffA, "PUT", { ...CAMPAIGN_BODY, campaignId: CAMPAIGN_OTHER_UNIT }),
        params(I.pgrA, I.gesA),
      );
      expect(wrong.status).toBe(422);
      expect((await wrong.json()).error.fields.campaignId).toBeDefined();
      expect((await rows())[0].campaign_id).toBe(CAMPAIGN_SAME_UNIT);
    });

    it("PGR publicado recusa PUT e DELETE (409) e mantém o registro", async () => {
      await PUT(req(staffA, "PUT", BODY), params(I.pgrA, I.gesA));
      await admin`update public.pgr set published_at = now() where id = ${I.pgrA}`;
      const put = await PUT(
        req(staffA, "PUT", {
          ...BODY,
          justification: "Tentativa de alterar PGR travado.",
        }),
        params(I.pgrA, I.gesA),
      );
      expect(put.status).toBe(409);
      const del = await DELETE(req(staffA, "DELETE"), params(I.pgrA, I.gesA));
      expect(del.status).toBe(409);
      expect(await rows()).toHaveLength(1);
      expect((await GET(req(staffA), params(I.pgrA, I.gesA))).status).toBe(200);
    });

    it("isolamento: outro tenant não vê nem altera (404) e não enxerga o registro no banco", async () => {
      await PUT(req(staffA, "PUT", BODY), params(I.pgrA, I.gesA));
      expect((await GET(req(ownerB), params(I.pgrA, I.gesA))).status).toBe(404);
      expect((await PUT(req(ownerB, "PUT", BODY), params(I.pgrA, I.gesA))).status).toBe(
        404,
      );
      expect((await DELETE(req(ownerB, "DELETE"), params(I.pgrA, I.gesA))).status).toBe(
        404,
      );
      expect(await rows()).toHaveLength(1);
    });

    it("cliente recebe 403", async () => {
      const client: Actor = { ...staffA, role: "client" };
      expect((await GET(req(client), params(I.pgrA, I.gesA))).status).toBe(403);
      expect((await PUT(req(client, "PUT", BODY), params(I.pgrA, I.gesA))).status).toBe(
        403,
      );
    });
  });

  describe("Server Actions", () => {
    it("salva, lê e remove com a autoria da sessão", async () => {
      const saved = await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY);
      expect(saved).toMatchObject({ ok: true, data: { recordedBy: "session-user-a" } });
      expect((await rows())[0].recorded_by).toBe("session-user-a");

      const read = await getPsychosocialEvaluationAction(I.pgrA, I.gesA);
      expect(read).toMatchObject({
        ok: true,
        data: { justification: BODY.justification },
      });

      const removed = await removePsychosocialEvaluationAction(I.pgrA, I.gesA);
      expect(removed).toEqual({ ok: true, data: { gesId: I.gesA } });
      expect(await rows()).toHaveLength(0);
    });

    it("mesmas regras: GES de outro PGR → NOT_FOUND, campanha de outra unidade → VALIDATION, PGR travado → recusa", async () => {
      expect(
        await savePsychosocialEvaluationAction(I.pgrA, GES_OTHER_PGR, BODY),
      ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
      expect(
        await removePsychosocialEvaluationAction(I.pgrA, GES_OTHER_PGR),
      ).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
      expect(
        await savePsychosocialEvaluationAction(I.pgrA, I.gesA, {
          ...CAMPAIGN_BODY,
          campaignId: CAMPAIGN_OTHER_UNIT,
        }),
      ).toMatchObject({
        ok: false,
        error: { code: "VALIDATION", fields: { campaignId: expect.any(String) } },
      });
      await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY);
      await admin`update public.pgr set published_at = now() where id = ${I.pgrA}`;
      expect(await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY)).toMatchObject({
        ok: false,
        error: { code: "ALREADY_SIGNED" },
      });
      expect(await removePsychosocialEvaluationAction(I.pgrA, I.gesA)).toMatchObject({
        ok: false,
        error: { code: "ALREADY_SIGNED" },
      });
      expect(await rows()).toHaveLength(1);
    });

    it("outro tenant → NOT_FOUND", async () => {
      mockedGate.mockResolvedValue({ ...ownerB, plan: "pro" });
      expect(await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY)).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
    });
  });

  describe("Conferência e consolidada", () => {
    const issueCodes = async () => {
      const readiness = await getPgrReadinessAction(I.pgrA);
      expect(readiness.ok).toBe(true);
      if (!readiness.ok) return;
      return readiness.data.issues.map((i) => i.code);
    };

    it("pendência bloqueante até haver registro; some com o registro e volta ao remover", async () => {
      expect(await issueCodes()).toContain("psychosocial_evaluation_missing");
      await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY);
      expect(await issueCodes()).not.toContain("psychosocial_evaluation_missing");
      await removePsychosocialEvaluationAction(I.pgrA, I.gesA);
      expect(await issueCodes()).toContain("psychosocial_evaluation_missing");
    });

    it("campanha apagada depois do registro não reabre a pendência", async () => {
      await savePsychosocialEvaluationAction(I.pgrA, I.gesA, CAMPAIGN_BODY);
      expect(await issueCodes()).not.toContain("psychosocial_evaluation_missing");
      await admin`delete from public.psychosocial_campaigns where id = ${CAMPAIGN_SAME_UNIT}`;
      expect((await rows())[0].campaign_id).toBeNull();
      expect(await issueCodes()).not.toContain("psychosocial_evaluation_missing");
    });

    it("GES tirado do PGR perde o registro: vinculado de novo, a pendência volta", async () => {
      await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY);
      expect(await removeGesFromPgrAction(I.pgrA, I.gesA)).toMatchObject({ ok: true });
      expect(await rows()).toHaveLength(0);
      expect(await addGesToPgrAction(I.pgrA, { gesId: I.gesA })).toMatchObject({
        ok: true,
      });
      expect(await issueCodes()).toContain("psychosocial_evaluation_missing");
    });

    it("a pendência some com risco psicossocial no inventário, sem registro", async () => {
      await admin`update public.risks set agent_type = 'psychosocial' where id = ${I.riskA}`;
      expect(await issueCodes()).not.toContain("psychosocial_evaluation_missing");
      expect(await rows()).toHaveLength(0);
    });

    it("a consolidada só ganha a chave do GES quando existe registro", async () => {
      const before = await getPgrConsolidatedAction(I.pgrA);
      expect(before.ok).toBe(true);
      if (!before.ok) return;
      expect("psychosocialEvaluation" in before.data.ges[0]).toBe(false);
      const hashBefore = JSON.stringify(before.data);

      await savePsychosocialEvaluationAction(I.pgrA, I.gesA, BODY);
      const withRecord = await getPgrConsolidatedAction(I.pgrA);
      expect(withRecord.ok).toBe(true);
      if (!withRecord.ok) return;
      expect(withRecord.data.ges[0].psychosocialEvaluation).toMatchObject({
        outcome: "not_identified",
        recordedBy: "session-user-a",
      });

      await removePsychosocialEvaluationAction(I.pgrA, I.gesA);
      const after = await getPgrConsolidatedAction(I.pgrA);
      expect(after.ok).toBe(true);
      if (!after.ok) return;
      expect(JSON.stringify(after.data)).toBe(hashBefore);
    });
  });
});
