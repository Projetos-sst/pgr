/**
 * NOB-110 (auditoria M-01/C-15): funções SECURITY DEFINER com EXECUTE para o app_runtime recusam
 * sessão sem tenant (app.current_org ausente ou vazio) e org diferente do tenant da sessão, por SQL
 * direto. Antes, `fatigue_checkin_lock` sem tenant travava (FOR SHARE) programa e versão de outra
 * org. O caminho normal continua: check-in pelo app (gatilho com tenant) e gravação do owner sem
 * tenant (manutenção, o gatilho trava direto). Dados fictícios.
 */
import type postgres from "postgres";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  createCheckin,
  createDraft,
  publishVersion,
  saveProgram,
} from "@/shared/server/medicine/fatigue-program-core";
import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";
import { linkByInvitation as link } from "../_helpers/professional-link";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const coordinator: TenantContext = { ...owner, userId: "coord", role: "collaborator" };
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000e1";
const today = todayInSaoPaulo();

(enabled ? describe : describe.skip)(
  "M-01: SECURITY DEFINER só no tenant da sessão",
  () => {
    let admin: ReturnType<typeof postgres>;
    let runtime: ReturnType<typeof postgres>;
    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
      runtime = (await import("postgres")).default(
        process.env.INTEGRATION_APP_RUNTIME_URL!,
        {
          max: 1,
          prepare: false,
        },
      );
    });
    afterAll(async () => {
      await runtime?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin`insert into users (id,email) values ('owner','o@example.test'),('coord','c@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','coord','collaborator')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '91101', 'physician', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
      await link(owner, COORDINATOR, {
        userId: "coord",
        reason: "Coordenadora fictícia.",
      });
    });

    const asRuntime = <T>(
      org: string | null,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) =>
      runtime.begin(async (tx) => {
        if (org !== null) await tx`select set_config('app.current_org', ${org}, true)`;
        await tx`select set_config('app.current_actor', 'owner', true)`;
        return fn(tx);
      }) as Promise<T>;

    async function program() {
      const saved = await saveProgram(coordinator, I.companyA, {
        objective: "Objetivo fictício M-01.",
        scope: "company",
        periodStart: "2026-01-01",
        minGroupSize: 3,
      });
      const draft = await createDraft(coordinator, I.companyA, {
        questions: [{ kind: "yes_no", text: "Pergunta fictícia" }],
      });
      const version = await publishVersion(coordinator, I.companyA, draft.id);
      return { programId: saved.id, version };
    }

    it("fatigue_checkin_lock: sem tenant, tenant vazio ou outra org → 42501; mesmo tenant → trava", async () => {
      const { programId, version } = await program();
      for (const org of [null, "", "org_b"])
        await expect(
          asRuntime(
            org,
            (tx) =>
              tx`select public.fatigue_checkin_lock('org_a', ${programId}::uuid, ${version.id}::uuid)`,
          ),
        ).rejects.toMatchObject({ code: "42501" });
      await expect(
        asRuntime(
          "org_a",
          (tx) =>
            tx`select public.fatigue_checkin_lock('org_a', ${programId}::uuid, ${version.id}::uuid)`,
        ),
      ).resolves.toHaveLength(1);

      // Caminho normal: check-in pelo app (gatilho com o tenant da sessão)...
      await expect(
        createCheckin(coordinator, I.companyA, {
          employeeId: I.employeeA,
          checkinDate: today,
          answers: version.questions.map((q) => ({ questionId: q.id, value: true })),
        }),
      ).resolves.toMatchObject({ employeeId: I.employeeA });
      // ...e gravação do owner sem tenant (manutenção): o gatilho trava direto, sem a função.
      await expect(
        admin`insert into fatigue_checkins (org_id, company_id, program_id, version_id, employee_id, checkin_date, recorded_by_medico_id, recorded_by)
        values ('org_a', ${I.companyA}, ${programId}, ${version.id}, ${I.employeeA}, ${today}::date, ${COORDINATOR}, 'coord')`,
      ).resolves.toBeDefined();
    });

    it("health_exam_is_active_reuse_source: sem tenant, tenant vazio ou outra org → 42501; mesmo tenant responde", async () => {
      const exam = "00000000-0000-4000-8000-0000000000aa";
      for (const org of [null, "", "org_b"])
        await expect(
          asRuntime(
            org,
            (tx) =>
              tx`select public.health_exam_is_active_reuse_source('org_a', ${exam}::uuid)`,
          ),
        ).rejects.toMatchObject({ code: "42501" });
      const [row] = (await asRuntime(
        "org_a",
        (tx) =>
          tx`select public.health_exam_is_active_reuse_source('org_a', ${exam}::uuid) as used`,
      )) as unknown as { used: boolean }[];
      expect(row.used).toBe(false);
    });
  },
);
