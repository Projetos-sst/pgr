/**
 * NOB-110 (auditoria final 29/12, P2-D): as linhas por GES da 0133 (`pgr_ges_exposed_snapshots`) e
 * da 0134 (`pgr_ges_psychosocial_evaluations`) só exigiam enxergar o PGR. Um PGR da unidade U2 pode
 * reaproveitar o GES da unidade U1 (mesma empresa); o colaborador restrito a U2 lia a justificativa
 * psicossocial e o congelamento de expostos do GES de U1, que ele não enxerga. A 0138 acrescenta a
 * policy RESTRICTIVE de escopo do ator sobre o `ges_id` (leitura e escrita). Owner e membro sem
 * escopo continuam vendo tudo. Dados fictícios.
 */
import postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

import { runAsActor } from "@/shared/db/session-actor";
import { withOrg } from "@/shared/db/with-org";
import { listPsychosocialRecordsByPgrTx } from "@/shared/db/repositories/pgr-psychosocial-evaluation";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const shouldRun = !!APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

const WORK_UNIT_U2 = "11111111-1111-1111-1111-1111111111a9";
const GES_U2 = "11111111-1111-1111-1111-11111111b2b2";
const PGR_U2 = "11111111-1111-1111-1111-11111111e2e2";
const RESTRICTED_U2 = "collab_u2";
const OWNER = "owner_a";

(shouldRun ? describe : describe.skip)(
  "Registros por GES do PGR (expostos congelados, avaliação psicossocial): escopo do ator",
  () => {
    let admin: Sql;
    let runtime: Sql;

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
      runtime = postgres(String(APP_RUNTIME_URL), { max: 1, prepare: false });
    });
    afterAll(async () => {
      await runtime.end({ timeout: 5 });
      await admin.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin`insert into users (id, email) values
        (${OWNER}, 'owner-a@example.test'), (${RESTRICTED_U2}, 'collab-u2@example.test')`;
      await admin`insert into org_memberships (org_id, user_id, role) values
        ('org_a', ${OWNER}, 'owner'), ('org_a', ${RESTRICTED_U2}, 'collaborator')`;
      await admin`insert into work_units (id, org_id, company_id, name, description)
        values (${WORK_UNIT_U2}, 'org_a', ${I.companyA}, 'WU A2', 'segunda unidade')`;
      await admin`insert into ges (id, org_id, company_id, work_unit_id, name)
        values (${GES_U2}, 'org_a', ${I.companyA}, ${WORK_UNIT_U2}, 'GES U2')`;
      await admin`insert into member_access_scopes (org_id, user_id, company_id, work_unit_id, area, granted_by)
        values ('org_a', ${RESTRICTED_U2}, ${I.companyA}, ${WORK_UNIT_U2}, 'safety', ${OWNER})`;
      await admin`insert into pgr (id, org_id, company_id, work_unit_id, issued_at, published_at)
        values (${PGR_U2}, 'org_a', ${I.companyA}, ${WORK_UNIT_U2}, '2026-11-01', now())`;
      // PGR de U2 com o GES da própria unidade e o GES A (U1) reaproveitado.
      await admin`insert into pgr_ges (org_id, pgr_id, ges_id) values
        ('org_a', ${PGR_U2}, ${GES_U2}), ('org_a', ${PGR_U2}, ${I.gesA})`;
      for (const gesId of [GES_U2, I.gesA]) {
        await admin`insert into pgr_ges_psychosocial_evaluations
          (org_id, pgr_id, ges_id, outcome, justification, listening_method, listening_description, confirmed_by, confirmed_on, recorded_by)
          values ('org_a', ${PGR_U2}, ${gesId}, 'not_identified', ${"Justificativa fictícia do GES " + gesId}, 'meeting', 'Reunião fictícia', 'Responsável fictício', '2026-11-01', ${OWNER})`;
        await admin`insert into pgr_ges_exposed_snapshots (org_id, pgr_id, ges_id, computed, effective)
          values ('org_a', ${PGR_U2}, ${gesId}, 3, 3)`;
      }
    });

    async function asActor<T>(
      actor: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) {
      return runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        await tx`select set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      });
    }
    const gesIdsOf = (rows: readonly { ges_id: string }[]) =>
      rows.map((r) => r.ges_id).sort();

    it("o colaborador restrito a U2 vê o PGR de U2, mas só os registros do GES da unidade dele", async () => {
      const seen = await asActor(RESTRICTED_U2, async (tx) => ({
        pgr: await tx`select id from pgr where id = ${PGR_U2}`,
        psychosocial: await tx<{ ges_id: string }[]>`
          select ges_id from pgr_ges_psychosocial_evaluations where pgr_id = ${PGR_U2}`,
        exposed: await tx<{ ges_id: string }[]>`
          select ges_id from pgr_ges_exposed_snapshots where pgr_id = ${PGR_U2}`,
      }));

      expect(seen.pgr).toHaveLength(1);
      expect(gesIdsOf(seen.psychosocial)).toEqual([GES_U2]);
      expect(gesIdsOf(seen.exposed)).toEqual([GES_U2]);
    });

    it("pelo repositório (listPsychosocialRecordsByPgrTx), a justificativa do GES de U1 não chega ao restrito", async () => {
      const records = await runAsActor(RESTRICTED_U2, () =>
        withOrg("org_a", (tx) => listPsychosocialRecordsByPgrTx(tx, "org_a", PGR_U2)),
      );
      expect([...records.keys()]).toEqual([GES_U2]);
    });

    const insertOutOfScope = () =>
      asActor(
        RESTRICTED_U2,
        (tx) =>
          tx`insert into pgr_ges_psychosocial_evaluations
          (org_id, pgr_id, ges_id, outcome, justification, listening_method, listening_description, confirmed_by, confirmed_on, recorded_by)
          values ('org_a', ${PGR_U2}, ${I.gesA}, 'not_identified', 'Justificativa fictícia fora do escopo', 'meeting', 'Reunião', 'Resp.', '2026-11-01', ${RESTRICTED_U2})`,
      ).then(
        () => "ok",
        (e: { code?: string }) => e.code,
      );

    it("PGR publicado: o registro fora do escopo também é recusado (trava de conteúdo da 0137 vem antes da RLS)", async () => {
      await admin`delete from pgr_ges_psychosocial_evaluations where ges_id = ${I.gesA}`;
      expect(await insertOutOfScope()).toBe("23514");
    });

    it("o restrito não grava registro por GES fora do escopo dele (WITH CHECK)", async () => {
      await admin`delete from pgr_ges_psychosocial_evaluations where ges_id = ${I.gesA}`;
      // PGR em rascunho, para isolar a policy de escopo: no publicado, a trava de conteúdo (gatilho
      // BEFORE da 0137) recusa antes do WITH CHECK, como o teste acima mostra.
      await admin`update pgr set published_at = null where id = ${PGR_U2}`;
      const inserted = await asActor(
        RESTRICTED_U2,
        (tx) =>
          tx`insert into pgr_ges_psychosocial_evaluations
          (org_id, pgr_id, ges_id, outcome, justification, listening_method, listening_description, confirmed_by, confirmed_on, recorded_by)
          values ('org_a', ${PGR_U2}, ${I.gesA}, 'not_identified', 'Justificativa fictícia fora do escopo', 'meeting', 'Reunião', 'Resp.', '2026-11-01', ${RESTRICTED_U2})`,
      ).then(
        () => "ok",
        (e: { code?: string }) => e.code,
      );
      expect(inserted).toBe("42501");
    });

    it("o owner continua vendo os registros de todos os GES do PGR", async () => {
      const seen = await asActor(OWNER, async (tx) => ({
        psychosocial: await tx<{ ges_id: string }[]>`
          select ges_id from pgr_ges_psychosocial_evaluations where pgr_id = ${PGR_U2}`,
        exposed: await tx<{ ges_id: string }[]>`
          select ges_id from pgr_ges_exposed_snapshots where pgr_id = ${PGR_U2}`,
      }));
      expect(gesIdsOf(seen.psychosocial)).toEqual([I.gesA, GES_U2].sort());
      expect(gesIdsOf(seen.exposed)).toEqual([I.gesA, GES_U2].sort());
    });

    it("o congelamento de expostos de GES já substituído continua visível a quem tem o escopo", async () => {
      await admin`update ges set deleted_at = now() where id = ${GES_U2}`;
      const seen = await asActor(
        RESTRICTED_U2,
        (tx) =>
          tx<
            { ges_id: string }[]
          >`select ges_id from pgr_ges_exposed_snapshots where pgr_id = ${PGR_U2}`,
      );
      expect(gesIdsOf(seen)).toEqual([GES_U2]);
    });
  },
);
