import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  requireOfficeStaff: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import {
  createControlMeasureAction,
  updateControlMeasureAction,
} from "@/shared/server/actions/pgr/control-measures";
import type { ControlMeasureInput } from "@/shared/domains/pgr/control-measure";
import { suggestMeasureDeadline } from "@/shared/domains/pgr/control-measure-deadline";
import { todayInSaoPaulo } from "@/shared/dates";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

const OTHER_DEADLINE = "2031-05-20";
const REASON = "Parada programada da fábrica";

function input(overrides: Partial<ControlMeasureInput> = {}): ControlMeasureInput {
  return {
    controlLevel: "collective_protection",
    applicable: true,
    actionWhat: "Enclausuramento",
    actionHow: "Projeto acústico",
    actionResponsible: "Maria Souza",
    ...overrides,
  };
}

type AuditRow = {
  action_deadline: string | null;
  deadline_justification: string | null;
  deadline_changed_by: string | null;
  deadline_changed_at: Date | null;
};

(shouldRun ? describe : describe.skip)(
  "Prazo padrão por classificação — justificativa da troca (control_measures)",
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

    async function setClassification(result: string): Promise<void> {
      await admin`
        update public.risk_assessments set result = ${result}
        where id = ${PGR_IDS.riskAssessmentA}
      `;
    }

    async function auditOf(id: string): Promise<AuditRow> {
      const [row] = await admin<AuditRow[]>`
        select action_deadline::text, deadline_justification, deadline_changed_by,
          deadline_changed_at
        from public.control_measures where id = ${id}
      `;
      return row;
    }

    it("criação com o prazo sugerido não exige justificativa e deixa a auditoria vazia", async () => {
      await setClassification("substantial");
      const created = await createControlMeasureAction(
        PGR_IDS.riskA,
        input({
          actionDeadline: suggestMeasureDeadline("substantial", todayInSaoPaulo()),
        }),
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const row = await auditOf(created.data.id);
      expect(row.deadline_justification).toBeNull();
      expect(row.deadline_changed_by).toBeNull();
      expect(row.deadline_changed_at).toBeNull();
    });

    it("criação com prazo diferente do sugerido e sem justificativa → VALIDATION", async () => {
      await setClassification("moderate");
      const result = await createControlMeasureAction(
        PGR_IDS.riskA,
        input({ actionDeadline: OTHER_DEADLINE }),
      );
      expect(!result.ok && result.error.code).toBe("VALIDATION");
    });

    it("criação com prazo diferente e justificativa grava motivo, autor e data", async () => {
      await setClassification("moderate");
      const created = await createControlMeasureAction(
        PGR_IDS.riskA,
        input({ actionDeadline: OTHER_DEADLINE, deadlineJustification: REASON }),
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const row = await auditOf(created.data.id);
      expect(row.action_deadline).toBe(OTHER_DEADLINE);
      expect(row.deadline_justification).toBe(REASON);
      expect(row.deadline_changed_by).not.toBeNull();
      expect(row.deadline_changed_at).toBeInstanceOf(Date);
    });

    it("risco intolerável: o prazo sugerido é hoje", async () => {
      await setClassification("intolerable");
      const today = todayInSaoPaulo();
      const created = await createControlMeasureAction(
        PGR_IDS.riskA,
        input({ actionDeadline: today }),
      );
      expect(created.ok).toBe(true);
      if (created.ok) expect(created.data.actionDeadline).toBe(today);
    });

    it("edição mantendo o prazo salvo não pede justificativa e preserva a auditoria", async () => {
      await setClassification("moderate");
      const created = await createControlMeasureAction(
        PGR_IDS.riskA,
        input({ actionDeadline: OTHER_DEADLINE, deadlineJustification: REASON }),
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const before = await auditOf(created.data.id);

      const updated = await updateControlMeasureAction(
        PGR_IDS.riskA,
        created.data.id,
        input({ actionDeadline: OTHER_DEADLINE, actionWhat: "Enclausuramento revisado" }),
      );
      expect(updated.ok).toBe(true);
      const after = await auditOf(created.data.id);
      expect(after.deadline_justification).toBe(REASON);
      expect(after.deadline_changed_by).toBe(before.deadline_changed_by);
      expect(after.deadline_changed_at?.getTime()).toBe(
        before.deadline_changed_at?.getTime(),
      );
    });

    it("edição trocando o prazo salvo sem justificativa → VALIDATION; com ela grava a nova troca", async () => {
      await setClassification("moderate");
      const created = await createControlMeasureAction(
        PGR_IDS.riskA,
        input({ actionDeadline: OTHER_DEADLINE, deadlineJustification: REASON }),
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const missing = await updateControlMeasureAction(
        PGR_IDS.riskA,
        created.data.id,
        input({ actionDeadline: "2032-01-10" }),
      );
      expect(!missing.ok && missing.error.code).toBe("VALIDATION");

      const updated = await updateControlMeasureAction(
        PGR_IDS.riskA,
        created.data.id,
        input({ actionDeadline: "2032-01-10", deadlineJustification: "Novo cronograma" }),
      );
      expect(updated.ok).toBe(true);
      const row = await auditOf(created.data.id);
      expect(row.action_deadline).toBe("2032-01-10");
      expect(row.deadline_justification).toBe("Novo cronograma");
    });

    it("edição que apaga o prazo salvo sem justificativa → VALIDATION; com ela grava o registro", async () => {
      await setClassification("tolerable");
      const created = await createControlMeasureAction(
        PGR_IDS.riskA,
        input({ applicable: false, actionDeadline: OTHER_DEADLINE }),
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const missing = await updateControlMeasureAction(
        PGR_IDS.riskA,
        created.data.id,
        input({ applicable: false }),
      );
      expect(!missing.ok && missing.error.code).toBe("VALIDATION");
      expect((await auditOf(created.data.id)).action_deadline).toBe(OTHER_DEADLINE);

      const cleared = await updateControlMeasureAction(
        PGR_IDS.riskA,
        created.data.id,
        input({ applicable: false, deadlineJustification: "Medida descartada" }),
      );
      expect(cleared.ok).toBe(true);
      const row = await auditOf(created.data.id);
      expect(row.action_deadline).toBeNull();
      expect(row.deadline_justification).toBe("Medida descartada");
      expect(row.deadline_changed_by).toBe("u");
      expect(row.deadline_changed_at).not.toBeNull();
    });

    it("edição de medida sem prazo salvo aplica a regra da criação", async () => {
      await setClassification("moderate");
      const missing = await updateControlMeasureAction(
        PGR_IDS.riskA,
        PGR_IDS.controlMeasureA,
        input({ actionDeadline: OTHER_DEADLINE }),
      );
      expect(!missing.ok && missing.error.code).toBe("VALIDATION");

      const ok = await updateControlMeasureAction(
        PGR_IDS.riskA,
        PGR_IDS.controlMeasureA,
        input({
          actionDeadline: suggestMeasureDeadline("moderate", todayInSaoPaulo()),
        }),
      );
      expect(ok.ok).toBe(true);
    });
  },
);
