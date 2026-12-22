import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  requireOfficeStaff: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { deleteControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";
import { removeGesFromPgrAction } from "@/shared/server/actions/pgr/pgr-ges";
import { deleteRiskFromPgrAction } from "@/shared/server/actions/pgr/pgr-risks";
import { RISK_NOT_IN_PGR_MESSAGE } from "@/shared/server/pgr/delete-risk-from-pgr";
import { assertPgrEditable } from "@/shared/server/pgr/pgr-lock";
import { createRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import {
  deleteRiskAction,
  getRiskDependentsAction,
} from "@/shared/server/actions/pgr/risks";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

const mockedGate = jest.mocked(requireOfficeStaff);
function asOwner(tenantId: string) {
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "free", role: "owner" });
}

const RISK_A2 = "11111111-1111-1111-1111-1111111111d8";
const GES_A2 = "11111111-1111-1111-1111-1111111111a9";

(shouldRun ? describe : describe.skip)("Inventário do PGR — exclusões", () => {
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

  async function insertPlan(originType: string, originId: string, status: string) {
    const [row] = await admin<{ id: string }[]>`
      insert into public.action_plans
        (org_id, origin_type, origin_id, what, why, who, "where", how, status)
      values ('org_a', ${originType}, ${originId}, 'o quê', 'porquê', 'quem', 'onde', 'como', ${status})
      returning id`;
    return row.id;
  }

  async function planStatus(id: string): Promise<string | undefined> {
    const [row] = await admin<{ status: string }[]>`
      select status from public.action_plans where id = ${id}`;
    return row?.status;
  }

  async function signPgrA() {
    await admin`update public.pgr set published_at = now() where id = ${PGR_IDS.pgrA}`;
  }

  describe("planos de ação não ficam órfãos", () => {
    it("excluir a medida cancela o plano ativo de origem e preserva o concluído", async () => {
      const active = await insertPlan(
        "control_measure",
        PGR_IDS.controlMeasureA,
        "planned",
      );
      const done = await insertPlan(
        "control_measure",
        PGR_IDS.controlMeasureA,
        "completed",
      );
      const del = await deleteControlMeasureAction(
        PGR_IDS.riskA,
        PGR_IDS.controlMeasureA,
      );
      expect(del.ok).toBe(true);
      expect(await planStatus(active)).toBe("cancelled");
      expect(await planStatus(done)).toBe("completed");
      const [cancelled] = await admin<{ cancelled_at: Date | null }[]>`
        select cancelled_at from public.action_plans where id = ${active}`;
      expect(cancelled.cancelled_at).not.toBeNull();
    });

    it("excluir o risco cancela planos das medidas e do próprio risco, sem tocar no concluído", async () => {
      const measurePlan = await insertPlan(
        "control_measure",
        PGR_IDS.controlMeasureA,
        "in_progress",
      );
      const riskPlan = await insertPlan("risk", PGR_IDS.riskA, "planned");
      const done = await insertPlan("risk", PGR_IDS.riskA, "completed");
      const del = await deleteRiskAction(PGR_IDS.riskA);
      expect(del.ok && del.data.cancelledPlans).toBe(2);
      expect(await planStatus(measurePlan)).toBe("cancelled");
      expect(await planStatus(riskPlan)).toBe("cancelled");
      expect(await planStatus(done)).toBe("completed");
    });
  });

  describe("excluir risco pelo documento", () => {
    async function addSecondRisk() {
      await admin`
        insert into public.risks (id, org_id, ges_id, agent_type, description)
        values (${RISK_A2}, 'org_a', ${PGR_IDS.gesA}, 'chemical', 'Poeira')`;
    }

    it("remove só aquele risco", async () => {
      await addSecondRisk();
      const del = await deleteRiskFromPgrAction(PGR_IDS.pgrA, PGR_IDS.riskA);
      expect(del.ok).toBe(true);
      const live = await admin<{ id: string }[]>`
        select id from public.risks
        where org_id = 'org_a' and deleted_at is null order by id`;
      expect(live.map((r) => r.id)).toEqual([RISK_A2]);
      const hidden = await admin<{ id: string }[]>`
        select id from public.risks
        where org_id = 'org_a' and deleted_at is not null`;
      expect(hidden.map((r) => r.id)).toEqual([PGR_IDS.riskA]);
    });

    it("PGR assinado recusa excluir risco com ALREADY_SIGNED e nada é apagado", async () => {
      await signPgrA();
      const del = await deleteRiskFromPgrAction(PGR_IDS.pgrA, PGR_IDS.riskA);
      expect(!del.ok && del.error.code).toBe("ALREADY_SIGNED");
      const rows = await admin`select id from public.risks where id = ${PGR_IDS.riskA}`;
      expect(rows).toHaveLength(1);
    });

    it("risco de GES não vinculado ao PGR → NOT_FOUND e nada é apagado", async () => {
      await admin`
        insert into public.ges (id, org_id, company_id, work_unit_id, name)
        values (${GES_A2}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, 'GES A2')`;
      await admin`
        insert into public.risks (id, org_id, ges_id, agent_type, description)
        values (${RISK_A2}, 'org_a', ${GES_A2}, 'physical', 'Calor')`;
      const del = await deleteRiskFromPgrAction(PGR_IDS.pgrA, RISK_A2);
      expect(!del.ok && del.error.code).toBe("NOT_FOUND");
      expect(!del.ok && del.error.message).toBe(RISK_NOT_IN_PGR_MESSAGE);
      const rows = await admin`select id from public.risks where id = ${RISK_A2}`;
      expect(rows).toHaveLength(1);
    });

    it("risco de outro escritório → NOT_FOUND na exclusão", async () => {
      const del = await deleteRiskFromPgrAction(PGR_IDS.pgrA, PGR_IDS.riskB);
      expect(!del.ok && del.error.code).toBe("NOT_FOUND");
      asOwner("org_b");
      const cross = await deleteRiskFromPgrAction(PGR_IDS.pgrA, PGR_IDS.riskA);
      expect(!cross.ok && cross.error.code).toBe("NOT_FOUND");
      const rows = await admin`select id from public.risks where id = ${PGR_IDS.riskA}`;
      expect(rows).toHaveLength(1);
    });

    it("ids malformados → NOT_FOUND, nunca erro interno", async () => {
      const del = await deleteRiskFromPgrAction("abc", "def");
      expect(!del.ok && del.error.code).toBe("NOT_FOUND");
    });
  });

  describe("dependentes do risco", () => {
    it("conta avaliações, medidas e planos ativos", async () => {
      await insertPlan("control_measure", PGR_IDS.controlMeasureA, "planned");
      await insertPlan("risk", PGR_IDS.riskA, "cancelled");
      const res = await getRiskDependentsAction(PGR_IDS.riskA);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.data).toEqual({
        assessments: 1,
        controlMeasures: 1,
        activeActionPlans: 1,
        pgrs: ["A Ltda · WU A"],
        issuedPgrs: [],
        gesId: PGR_IDS.gesA,
      });
    });

    it("lista o outro PGR que usa o GES e exclui o PGR atual", async () => {
      await admin`
        insert into public.pgr (id, org_id, company_id, work_unit_id)
        values (${PGR_IDS.pgrA2}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA})`;
      await admin`
        insert into public.pgr_ges (org_id, pgr_id, ges_id)
        values ('org_a', ${PGR_IDS.pgrA2}, ${PGR_IDS.gesA})`;
      const fromA = await getRiskDependentsAction(PGR_IDS.riskA, PGR_IDS.pgrA);
      expect(fromA.ok && fromA.data.pgrs).toEqual(["A Ltda · WU A"]);
      const fromA2 = await getRiskDependentsAction(PGR_IDS.riskA, PGR_IDS.pgrA2);
      expect(fromA2.ok && fromA2.data.pgrs).toEqual(["A Ltda · WU A"]);
      const all = await getRiskDependentsAction(PGR_IDS.riskA);
      expect(all.ok && all.data.pgrs).toHaveLength(2);
    });

    it("separa o outro PGR publicado na lista de emitidos, com a data de emissão", async () => {
      await admin`
        insert into public.pgr (id, org_id, company_id, work_unit_id, issued_at, published_at)
        values (${PGR_IDS.pgrA2}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, '2026-11-01', now())`;
      await admin`
        insert into public.pgr_ges (org_id, pgr_id, ges_id)
        values ('org_a', ${PGR_IDS.pgrA2}, ${PGR_IDS.gesA})`;
      const fromA = await getRiskDependentsAction(PGR_IDS.riskA, PGR_IDS.pgrA);
      expect(fromA.ok && fromA.data).toMatchObject({
        pgrs: [],
        issuedPgrs: ["A Ltda · WU A · emitido em 01/11/2026"],
        gesId: PGR_IDS.gesA,
      });
    });

    it("separa na lista de emitidos o outro PGR cuja última assinatura foi concluída", async () => {
      await admin`
        insert into public.pgr (id, org_id, company_id, work_unit_id)
        values (${PGR_IDS.pgrA2}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA})`;
      await admin`
        insert into public.pgr_ges (org_id, pgr_id, ges_id)
        values ('org_a', ${PGR_IDS.pgrA2}, ${PGR_IDS.gesA})`;
      await admin`
        insert into public.signature_requests
          (org_id, target_type, target_id, token_hash, payload, status, expires_at)
        values ('org_a', 'pgr', ${PGR_IDS.pgrA2}, 'hash-pgr-a2', '{}', 'signed', now() + interval '1 day')`;
      const fromA = await getRiskDependentsAction(PGR_IDS.riskA, PGR_IDS.pgrA);
      expect(fromA.ok && fromA.data).toMatchObject({
        pgrs: [],
        issuedPgrs: ["A Ltda · WU A"],
        gesId: PGR_IDS.gesA,
      });
    });

    it("a lista de emitidos segue a trava do PGR: assinatura concluída seguida de pedido novo pendente não conta como emitido", async () => {
      await admin`
        insert into public.pgr (id, org_id, company_id, work_unit_id)
        values (${PGR_IDS.pgrA2}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA})`;
      await admin`
        insert into public.pgr_ges (org_id, pgr_id, ges_id)
        values ('org_a', ${PGR_IDS.pgrA2}, ${PGR_IDS.gesA})`;
      await admin`
        insert into public.signature_requests
          (org_id, target_type, target_id, token_hash, payload, status, expires_at, created_at)
        values
          ('org_a', 'pgr', ${PGR_IDS.pgrA2}, 'hash-pgr-a2-old', '{}', 'signed', now() + interval '1 day', now() - interval '1 day'),
          ('org_a', 'pgr', ${PGR_IDS.pgrA2}, 'hash-pgr-a2-new', '{}', 'pending', now() + interval '1 day', now())`;
      await expect(assertPgrEditable("org_a", PGR_IDS.pgrA2)).resolves.toBeUndefined();
      const fromA = await getRiskDependentsAction(PGR_IDS.riskA, PGR_IDS.pgrA);
      expect(fromA.ok && fromA.data).toMatchObject({
        pgrs: ["A Ltda · WU A"],
        issuedPgrs: [],
        gesId: PGR_IDS.gesA,
      });
    });

    it("risco de outro escritório ou inexistente → NOT_FOUND", async () => {
      const cross = await getRiskDependentsAction(PGR_IDS.riskB);
      expect(!cross.ok && cross.error.code).toBe("NOT_FOUND");
      const missing = await getRiskDependentsAction(
        "99999999-9999-9999-9999-999999999999",
      );
      expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
    });
  });

  describe("retirar GES do PGR", () => {
    it("mantém o GES e os riscos no cadastro", async () => {
      const del = await removeGesFromPgrAction(PGR_IDS.pgrA, PGR_IDS.gesA);
      expect(del.ok).toBe(true);
      const links =
        await admin`select id from public.pgr_ges where pgr_id = ${PGR_IDS.pgrA}`;
      expect(links).toHaveLength(0);
      const gesRows = await admin`select id from public.ges where id = ${PGR_IDS.gesA}`;
      expect(gesRows).toHaveLength(1);
      const riskRows =
        await admin`select id from public.risks where id = ${PGR_IDS.riskA}`;
      expect(riskRows).toHaveLength(1);
    });

    it("PGR assinado recusa retirar GES", async () => {
      await signPgrA();
      const del = await removeGesFromPgrAction(PGR_IDS.pgrA, PGR_IDS.gesA);
      expect(!del.ok && del.error.code).toBe("ALREADY_SIGNED");
      const links =
        await admin`select id from public.pgr_ges where pgr_id = ${PGR_IDS.pgrA}`;
      expect(links).toHaveLength(1);
    });
  });

  describe("avaliações", () => {
    it("nova avaliação preserva a anterior no histórico", async () => {
      const created = await createRiskAssessmentAction(PGR_IDS.riskA, {
        criterion: "qualitative",
        probability: 4,
        severity: 4,
        uncertaintyDegree: 0,
        assessedAt: "2026-07-08",
        activityInProgress: false,
        immediateAction: "provisional_measure",
        immediateActionDescription: "Isolamento provisório da área",
      });
      expect(created.ok).toBe(true);
      const rows = await admin<{ id: string }[]>`
        select id from public.risk_assessments where risk_id = ${PGR_IDS.riskA}`;
      expect(rows).toHaveLength(2);
      expect(rows.map((r) => r.id)).toContain(PGR_IDS.riskAssessmentA);
    });
  });
});
