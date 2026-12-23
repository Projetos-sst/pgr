import type postgres from "postgres";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { copyGesAction } from "@/shared/server/actions/pgr/ges-copy";
import { createGesVersion } from "@/shared/db/repositories/ges-copy";
import { getPgrGenerationSnapshot } from "@/shared/db/repositories/pgr-generation-snapshot";
import { getPgrReadiness } from "@/shared/server/pgr/pgr-readiness-core";
import { adminClient, applyMigrations } from "../_helpers/db";
import {
  seedPgrBase,
  seedPsychosocialEvaluationA,
  PGR_IDS as I,
} from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const PUBLISHED_PGR_GES = "11111111-1111-1111-1111-1111111111f1";

async function psychosocialByGes(pgrId: string) {
  const snapshot = await getPgrGenerationSnapshot("org_a", pgrId);
  return (snapshot?.consolidated.ges ?? []).map((group) => ({
    name: group.name,
    evaluated: group.psychosocialEvaluation !== undefined,
  }));
}

async function missingEvaluationContexts(pgrId: string) {
  const readiness = await getPgrReadiness("org_a", pgrId);
  return readiness.issues
    .filter((issue) => issue.code === "psychosocial_evaluation_missing")
    .map((issue) => [issue.context, issue.severity]);
}

(shouldRun ? describe : describe.skip)(
  "Avaliação psicossocial na cópia e na nova versão do GES",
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
      await seedPsychosocialEvaluationA(admin);
      jest
        .mocked(requireOfficeStaff)
        .mockResolvedValue({
          userId: "u",
          tenantId: "org_a",
          plan: "pro",
          role: "owner",
        });
    });

    it("a cópia entra no PGR sem avaliação e cobra a pendência, e a origem continua avaliada", async () => {
      const res = await copyGesAction(I.gesA, {
        companyId: I.companyA,
        workUnitId: I.workUnitA,
        pgrId: I.pgrA,
        name: "GES Copiado",
        jobRoles: [{ jobRoleId: I.jobRoleA, workerCount: 1 }],
      });
      expect(res.ok).toBe(true);
      expect(await psychosocialByGes(I.pgrA)).toEqual(
        expect.arrayContaining([
          { name: "GES A", evaluated: true },
          { name: "GES Copiado", evaluated: false },
        ]),
      );
      expect(await missingEvaluationContexts(I.pgrA)).toEqual([
        ["GES Copiado", "blocking"],
      ]);
    });

    it("a nova versão volta a cobrar a avaliação no PGR em elaboração e o PGR publicado mantém a dele", async () => {
      await admin.unsafe(`
        insert into public.pgr (id, org_id, company_id, work_unit_id, published_at)
          values ('${I.pgrA2}','org_a','${I.companyA}','${I.workUnitA}', now());
        insert into public.pgr_ges (id, org_id, pgr_id, ges_id)
          values ('${PUBLISHED_PGR_GES}','org_a','${I.pgrA2}','${I.gesA}');
        insert into public.pgr_ges_psychosocial_evaluations
          (org_id, pgr_id, ges_id, outcome, justification, listening_method,
           confirmed_by, confirmed_on, recorded_by)
          values ('org_a','${I.pgrA2}','${I.gesA}','not_identified',
                  'Trabalhadores ouvidos em reunião.','meeting',
                  'Pessoa Fictícia','2026-03-10','seed-user');
      `);
      const publishedBefore = await getPgrGenerationSnapshot("org_a", I.pgrA2);

      const { id, replacedInPgrs } = await createGesVersion("org_a", I.gesA);

      expect(replacedInPgrs).toBe(1);
      const draft = await getPgrGenerationSnapshot("org_a", I.pgrA);
      expect(draft?.consolidated.ges.map((group) => group.id)).toEqual([id]);
      expect(await psychosocialByGes(I.pgrA)).toEqual([
        { name: "GES A", evaluated: false },
      ]);
      expect(await missingEvaluationContexts(I.pgrA)).toEqual([["GES A", "blocking"]]);

      const publishedAfter = await getPgrGenerationSnapshot("org_a", I.pgrA2);
      expect(publishedAfter?.consolidated.ges.map((group) => group.id)).toEqual([I.gesA]);
      expect(await psychosocialByGes(I.pgrA2)).toEqual([
        { name: "GES A", evaluated: true },
      ]);
      expect(publishedAfter).toEqual(publishedBefore);
    });
  },
);
