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
import { POST as CONFIRM_ERGONOMIC } from "@/app/api/v1/ergonomic-evaluations/[id]/confirm/route";
import { POST as CONFIRM_ASSESSMENT } from "@/app/api/v1/risk-assessments/[id]/confirm/route";
import { PUT as PUT_ASSESSMENT } from "@/app/api/v1/risk-assessments/[id]/route";
import { createControlMeasure } from "@/shared/db/repositories/control-measures";
import { getGesCopyPreview } from "@/shared/db/repositories/ges-copy";
import { listGesRisks } from "@/shared/db/repositories/ges-risks";
import { getPgrConsolidated } from "@/shared/db/repositories/pgr-consolidated";
import type { ControlMeasureWriteValues } from "@/shared/domains/pgr/control-measure";
import { riskPlanState } from "@/shared/domains/pgr/plan-coverage";
import {
  getMedicalRiskInventoryAction,
  registerMedicalRiskSourceAction,
} from "@/shared/server/actions/medicine/risk-sources";
import { confirmErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ergonomic-evaluations";
import { createGesVersionAction } from "@/shared/server/actions/pgr/ges";
import { copyGesAction } from "@/shared/server/actions/pgr/ges-copy";
import {
  confirmRiskAssessmentAction,
  updateRiskAssessmentAction,
} from "@/shared/server/actions/pgr/risk-assessments";
import { getPgrReadiness } from "@/shared/server/pgr/pgr-readiness-core";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = jest.mocked(requireOfficeStaff);

const X = {
  riskErgo: "44444444-4444-4444-8444-4444444444a1",
  newerQuantitative: "44444444-4444-4444-8444-4444444444a2",
};

const asStaff = (tenantId: string) =>
  mockedGate.mockResolvedValue({
    userId: "conferente",
    tenantId,
    plan: "pro",
    role: "owner",
  });

function rest(method: string, path: string, body?: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/v1/${path}`, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": "org_a",
      "x-dev-role": "owner",
      "x-dev-user": "revisor-api",
    },
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

type Row = Record<string, unknown>;

(enabled ? describe : describe.skip)(
  "GES copiado: avaliação pendente de validação",
  () => {
    let admin: ReturnType<typeof postgres>;

    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages=warning`;
      await applyMigrations(admin);
    });

    afterAll(async () => {
      delete process.env.DEV_API_AUTH_BYPASS;
      await admin.end({ timeout: 5 });
    });

    beforeEach(async () => {
      await seedPgrBase(admin);
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      mockedGate.mockReset();
      asStaff("org_a");
      await admin.unsafe(`
      insert into public.risk_assessments
        (id, org_id, risk_id, criterion, probability, severity, risk_level, assessed_at,
         evaluation_method, measured_value, measured_unit, tolerance_limit_value,
         tolerance_limit, nr09_conclusion, result)
      values
        ('${X.newerQuantitative}','org_a','${I.riskA}','quantitative',4,4,16,'2025-06-01',
         'Dosimetria',91.5,'db_a',85,'85 dB(A)','above_limit','high');
      insert into public.risks (id, org_id, ges_id, agent_type, description, hazard, sources, possible_injuries)
      values ('${X.riskErgo}','org_a','${I.gesA}','ergonomic','Postura inadequada','Postura','Bancada','Dor lombar');
      insert into public.ergonomic_evaluations (org_id, risk_id, posture, method, assessed_at)
      values ('org_a','${X.riskErgo}','inadequate','RULA','2025-01-01');
      insert into public.risk_assessments
        (org_id, risk_id, criterion, probability, severity, risk_level, assessed_at, result)
      values ('org_a','${X.riskErgo}','qualitative',2,2,4,'2025-01-01','low');
    `);
    });

    async function copyIntoPgrA(): Promise<string> {
      const res = await copyGesAction(I.gesA, {
        companyId: I.companyA,
        workUnitId: I.workUnitA,
        name: "GES copiado",
        jobRoles: [{ jobRoleId: I.jobRoleA, workerCount: 2 }],
        pgrId: I.pgrA,
      });
      expect(res.ok).toBe(true);
      return res.ok ? res.data.id : "";
    }

    async function answerImmediateAction(gesId: string): Promise<void> {
      await admin`update risk_assessments ra set activity_in_progress = false,
        immediate_action = 'activity_stopped',
        immediate_action_description = 'Atividade parada até conferir a avaliação copiada.'
        from risks r where r.id = ra.risk_id and r.ges_id = ${gesId}`;
    }

    async function copiedAssessments(gesId: string): Promise<Row[]> {
      return admin.unsafe<Row[]>(
        `select ra.*, r.description as risk_description, r.id as copied_risk_id
         from public.risk_assessments ra join public.risks r on r.id = ra.risk_id
        where r.ges_id = '${gesId}' order by r.description`,
      );
    }

    it("leva a avaliação mais recente pendente de validação, sem medição nem conclusão", async () => {
      const gesId = await copyIntoPgrA();
      const rows = await copiedAssessments(gesId);
      expect(rows).toHaveLength(2);
      const noise = rows.find((row) => row.risk_description === "Ruído contínuo");
      expect(noise).toMatchObject({
        criterion: "quantitative",
        probability: 4,
        severity: 4,
        risk_level: 16,
        pending_validation: true,
        validated_at: null,
        validated_by: null,
        measured_value: null,
        measured_unit: null,
        tolerance_limit_value: null,
        tolerance_limit: null,
        evaluation_method: null,
        nr09_conclusion: null,
        result: null,
      });
      const nr17 = await admin.unsafe<Row[]>(
        `select e.pending_validation from public.ergonomic_evaluations e
         join public.risks r on r.id = e.risk_id where r.ges_id = '${gesId}'`,
      );
      expect(nr17).toEqual([{ pending_validation: true }]);
    });

    it("pendente não conta como avaliada no consolidado e a Conferência bloqueia com link para confirmar", async () => {
      const gesId = await copyIntoPgrA();
      const consolidated = await getPgrConsolidated("org_a", I.pgrA);
      const copiedGroup = consolidated?.ges.find((group) => group.id === gesId);
      expect(copiedGroup?.risks).toHaveLength(2);
      for (const risk of copiedGroup?.risks ?? []) {
        expect(risk.assessment).toBeNull();
        expect(risk.pendingAssessment).toBe(true);
      }
      const ergo = copiedGroup?.risks.find(
        (risk) => risk.description === "Postura inadequada",
      );
      expect(ergo?.ergonomic).toBeNull();
      expect(ergo?.ergonomicPending).toBe(true);

      const original = consolidated?.ges.find((group) => group.id === I.gesA);
      for (const risk of original?.risks ?? []) {
        expect(risk).not.toHaveProperty("pendingAssessment");
        expect(risk).not.toHaveProperty("ergonomicPending");
      }

      const readiness = await getPgrReadiness("org_a", I.pgrA);
      const back = encodeURIComponent(`/pgr/${I.pgrA}?tab=documents`);
      const pending = readiness.issues.filter((issue) =>
        ["assessment_pending_validation", "ergonomic_pending_validation"].includes(
          issue.code,
        ),
      );
      const ergoRiskId = String(ergo?.id);
      const noiseRiskId = String(
        copiedGroup?.risks.find((risk) => risk.description === "Ruído contínuo")?.id,
      );
      expect(pending.map((issue) => [issue.code, issue.href, issue.severity])).toEqual(
        expect.arrayContaining([
          [
            "assessment_pending_validation",
            `/risks/${noiseRiskId}/assessments?returnTo=${back}`,
            "blocking",
          ],
          [
            "assessment_pending_validation",
            `/risks/${ergoRiskId}/assessments?returnTo=${back}`,
            "blocking",
          ],
          [
            "ergonomic_pending_validation",
            `/risks/${ergoRiskId}/ergonomic-evaluations?returnTo=${back}`,
            "blocking",
          ],
        ]),
      );
      expect(pending).toHaveLength(3);
      expect(readiness.ready).toBe(false);
      expect(
        readiness.issues.some(
          (issue) =>
            issue.code === "assessment_missing" && issue.href.includes(noiseRiskId),
        ),
      ).toBe(false);
    });

    it("confirmar pela Server Action grava quem e quando, é idempotente e tira a pendência", async () => {
      const gesId = await copyIntoPgrA();
      await answerImmediateAction(gesId);
      const [noise] = (await copiedAssessments(gesId)).filter(
        (row) => row.risk_description === "Ruído contínuo",
      );
      const first = await confirmRiskAssessmentAction(
        String(noise.risk_id),
        String(noise.id),
      );
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.data).toMatchObject({
        pendingValidation: false,
        validatedBy: "conferente",
      });
      expect(first.data.validatedAt).toBeInstanceOf(Date);

      mockedGate.mockResolvedValue({
        userId: "outra-pessoa",
        tenantId: "org_a",
        plan: "pro",
        role: "owner",
      });
      const second = await confirmRiskAssessmentAction(
        String(noise.risk_id),
        String(noise.id),
      );
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.data.validatedBy).toBe("conferente");
      expect(second.data.validatedAt?.toISOString()).toBe(
        first.data.validatedAt?.toISOString(),
      );

      const consolidated = await getPgrConsolidated("org_a", I.pgrA);
      const risk = consolidated?.ges
        .find((group) => group.id === gesId)
        ?.risks.find((item) => item.id === noise.risk_id);
      expect(risk?.assessment).toMatchObject({
        probability: 4,
        severity: 4,
        riskLevel: 16,
      });
      expect(risk?.assessment?.result).not.toBeNull();
      expect(risk).not.toHaveProperty("pendingAssessment");
    });

    it("confirmar pela REST grava o usuário da requisição e a ergonômica deixa de bloquear", async () => {
      const gesId = await copyIntoPgrA();
      await answerImmediateAction(gesId);
      const [evaluation] = await admin.unsafe<Row[]>(
        `select e.id from public.ergonomic_evaluations e
         join public.risks r on r.id = e.risk_id where r.ges_id = '${gesId}'`,
      );
      const res = await CONFIRM_ERGONOMIC(
        rest("POST", `ergonomic-evaluations/${evaluation.id}/confirm`),
        params(String(evaluation.id)),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({
        pendingValidation: false,
        validatedBy: "revisor-api",
      });

      const assessments = await copiedAssessments(gesId);
      for (const row of assessments) {
        const confirmed = await CONFIRM_ASSESSMENT(
          rest("POST", `risk-assessments/${row.id}/confirm`),
          params(String(row.id)),
        );
        expect(confirmed.status).toBe(200);
      }
      const readiness = await getPgrReadiness("org_a", I.pgrA);
      const copiedRiskIds = new Set(assessments.map((row) => String(row.risk_id)));
      expect(
        readiness.issues.filter(
          (issue) =>
            issue.code.endsWith("_pending_validation") ||
            (issue.code === "classification_changed" &&
              [...copiedRiskIds].some((id) => issue.href.includes(id))),
        ),
      ).toEqual([]);
    });

    it("confirmar avaliação copiada que vira intolerável exige a providência imediata (ação e REST)", async () => {
      const [pending] = await admin<{ id: string }[]>`insert into risk_assessments
        (org_id, risk_id, criterion, probability, severity, risk_level, assessed_at, pending_validation)
        values ('org_a', ${I.riskA}, 'qualitative', 5, 5, 25, '2026-06-01', true) returning id`;

      const action = await confirmRiskAssessmentAction(I.riskA, pending.id);
      expect(action.ok).toBe(false);
      if (!action.ok) expect(action.error.code).toBe("VALIDATION");
      const res = await CONFIRM_ASSESSMENT(
        rest("POST", `risk-assessments/${pending.id}/confirm`),
        params(pending.id),
      );
      expect(res.status).toBe(422);
      const [still] = await admin<{ pending_validation: boolean }[]>`
        select pending_validation from risk_assessments where id = ${pending.id}`;
      expect(still.pending_validation).toBe(true);

      await admin`update risk_assessments set immediate_action = 'activity_stopped',
        immediate_action_description = 'Atividade parada até instalar a proteção coletiva.'
        where id = ${pending.id}`;
      const confirmed = await confirmRiskAssessmentAction(I.riskA, pending.id);
      expect(confirmed.ok && confirmed.data.result).toBe("intolerable");
      expect(confirmed.ok && confirmed.data.pendingValidation).toBe(false);
    });

    it("outro escritório recebe 404 na ação e na REST, sem alterar nada", async () => {
      const action = await confirmRiskAssessmentAction(I.riskB, I.riskAssessmentB);
      expect(action.ok).toBe(false);
      if (!action.ok) expect(action.error.code).toBe("NOT_FOUND");
      const ergo = await confirmErgonomicEvaluationAction(I.riskB, I.riskAssessmentB);
      expect(ergo.ok).toBe(false);
      if (!ergo.ok) expect(ergo.error.code).toBe("NOT_FOUND");
      const res = await CONFIRM_ASSESSMENT(
        rest("POST", `risk-assessments/${I.riskAssessmentB}/confirm`),
        params(I.riskAssessmentB),
      );
      expect(res.status).toBe(404);
      const [row] = await admin.unsafe<Row[]>(
        `select validated_by from public.risk_assessments where id = '${I.riskAssessmentB}'`,
      );
      expect(row.validated_by).toBeNull();
    });

    it("a lista de riscos do GES marca a pendente e desmarca depois de confirmar", async () => {
      const gesId = await copyIntoPgrA();
      const before = await listGesRisks("org_a", gesId);
      expect(before.rows.length).toBeGreaterThan(0);
      expect(before.rows.every((row) => row.pendingAssessment === true)).toBe(true);
      expect(before.rows.every((row) => row.result === null)).toBe(true);
      expect(
        before.rows.map((row) => riskPlanState(row.coverage, row.result)),
      ).not.toEqual(expect.arrayContaining(["monitoring_only"]));
      expect(
        before.rows.map((row) => riskPlanState(row.coverage, row.result)),
      ).not.toEqual(expect.arrayContaining(["no_action_required"]));

      await answerImmediateAction(gesId);
      for (const row of await copiedAssessments(gesId)) {
        await confirmRiskAssessmentAction(String(row.risk_id), String(row.id));
      }
      const after = await listGesRisks("org_a", gesId);
      expect(after.rows.some((row) => row.pendingAssessment)).toBe(false);
      expect(after.rows.every((row) => row.result !== null)).toBe(true);
    });

    it("o prazo da medida ignora a classificação pendente e passa a exigir depois de confirmar", async () => {
      const gesId = await copyIntoPgrA();
      const [noise] = (await copiedAssessments(gesId)).filter(
        (row) => row.risk_description === "Ruído contínuo",
      );
      const values: ControlMeasureWriteValues = {
        controlLevel: "ppe",
        applicable: true,
        actionWhat: "Protetor auricular",
        deadlineJustification: null,
      };
      await expect(
        createControlMeasure("org_a", String(noise.risk_id), values),
      ).resolves.toMatchObject({ applicable: true });

      await answerImmediateAction(gesId);
      await confirmRiskAssessmentAction(String(noise.risk_id), String(noise.id));
      await expect(
        createControlMeasure("org_a", String(noise.risk_id), values),
      ).rejects.toThrow(/exige responsável e prazo/);
    });

    it("ergonômica confirmada antiga mais uma pendente nova não bloqueia a Conferência", async () => {
      await admin.unsafe(`
      insert into public.ergonomic_evaluations
        (org_id, risk_id, posture, method, assessed_at, pending_validation)
      values ('org_a','${X.riskErgo}','adequate','RULA','2025-03-01', true);
    `);
      const consolidated = await getPgrConsolidated("org_a", I.pgrA);
      const risk = consolidated?.ges
        .flatMap((group) => group.risks)
        .find((item) => item.id === X.riskErgo);
      expect(risk).toBeDefined();
      expect(risk).not.toHaveProperty("ergonomicPending");
    });

    it("a prévia não conta risco excluído do GES de origem", async () => {
      const before = await getGesCopyPreview("org_a", I.gesA);
      await admin.unsafe(
        `update public.risks set deleted_at = now() where id = '${X.riskErgo}'`,
      );
      const after = await getGesCopyPreview("org_a", I.gesA);
      expect(after.riskCount).toBe(before.riskCount - 1);
      expect(after.pendingAssessmentCount).toBe(before.pendingAssessmentCount - 1);
      expect(after.nr17Count).toBe(before.nr17Count - 1);
    });

    it("editar a avaliação pendente (ação e PUT) não confirma", async () => {
      const gesId = await copyIntoPgrA();
      const [noise] = (await copiedAssessments(gesId)).filter(
        (row) => row.risk_description === "Ruído contínuo",
      );
      const values = {
        criterion: "qualitative",
        probability: 3,
        severity: 3,
        uncertaintyDegree: 0,
        assessedAt: "2026-01-10",
      } as const;
      const updated = await updateRiskAssessmentAction(
        String(noise.risk_id),
        String(noise.id),
        values,
      );
      expect(updated.ok).toBe(true);
      const put = await PUT_ASSESSMENT(
        rest("PUT", `risk-assessments/${noise.id}`, {
          ...values,
          pendingValidation: false,
          validatedBy: "invasor",
        }),
        params(String(noise.id)),
      );
      expect(put.status).toBe(200);
      const [row] = await admin.unsafe<Row[]>(
        `select pending_validation, validated_by, probability from public.risk_assessments where id = '${noise.id}'`,
      );
      expect(row).toEqual({
        pending_validation: true,
        validated_by: null,
        probability: 3,
      });
    });

    it("nova versão do GES mantém o estado de validação da origem", async () => {
      const copiedId = await copyIntoPgrA();
      const version = await createGesVersionAction(copiedId);
      expect(version.ok).toBe(true);
      if (!version.ok) return;
      const pendingInVersion = await copiedAssessments(version.data.id);
      expect(pendingInVersion.map((row) => row.pending_validation)).toEqual([true, true]);

      const original = await createGesVersionAction(I.gesA);
      expect(original.ok).toBe(true);
      if (!original.ok) return;
      const confirmedInVersion = await copiedAssessments(original.data.id);
      expect(confirmedInVersion.length).toBeGreaterThan(0);
      expect(confirmedInVersion.every((row) => row.pending_validation === false)).toBe(
        true,
      );
    });

    it("avaliação pendente não muda a fonte da Medicina nem o seu hash", async () => {
      await admin`delete from risks where id = ${X.riskErgo}`;
      await admin`delete from risk_assessments where id = ${X.newerQuantitative}`;
      const created = await registerMedicalRiskSourceAction(I.companyA, {
        kind: "internal",
        pgrId: I.pgrA,
      });
      expect(created.ok).toBe(true);
      const digestBefore = await admin<{ d: string }[]>`
      select public.medical_risk_basis_digest('org_a', ${I.companyA}) as d`;

      await admin`insert into risk_assessments
      (org_id, risk_id, criterion, probability, severity, risk_level, assessed_at, pending_validation)
      values ('org_a', ${I.riskA}, 'qualitative', 5, 5, 25, '2026-06-01', true)`;
      const inventory = await getMedicalRiskInventoryAction(I.companyA);
      expect(inventory.ok && inventory.data.rows[0].freshness).toBe("current");
      const digestAfter = await admin<{ d: string }[]>`
      select public.medical_risk_basis_digest('org_a', ${I.companyA}) as d`;
      expect(digestAfter[0].d).toBe(digestBefore[0].d);

      await admin`update risk_assessments set pending_validation = false,
      validated_at = now(), validated_by = 'conferente'
      where risk_id = ${I.riskA} and assessed_at = '2026-06-01'`;
      const changed = await getMedicalRiskInventoryAction(I.companyA);
      expect(changed.ok && changed.data.rows[0].freshness).toBe("changed");
    });
  },
);
