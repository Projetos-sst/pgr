/**
 * NOB-110 (auditoria final 29/12, achado P2-A reclassificado como P1): a trava de "PGR emitido" na
 * exclusão de GES e de risco não pode depender do que o ator enxerga. O GES de uma unidade (U1)
 * pode ser reaproveitado no PGR de outra unidade (U2) da mesma empresa; o colaborador restrito a U1
 * não enxerga o PGR de U2 pela RLS. Antes da 0138, `classifyGesPgrsTx` (RLS do ator) não achava o
 * PGR emitido e as RPCs SECURITY DEFINER `soft_delete_ges`/`soft_delete_risk` excluíam. Agora a
 * trava mora dentro das RPCs (todos os PGRs da organização, independente da RLS do ator), com os
 * PGRs do GES travados na mesma transação (sem TOCTOU com publicação, assinatura e emissão), e um
 * ator restrito também não exclui GES/risco que está em PGR fora do escopo dele. Superfícies:
 * Server Action, REST e SQL direto como `app_runtime`. Dados fictícios.
 */
import postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));

import { DELETE as GES_DELETE } from "@/app/api/v1/ges/[id]/route";
import { DELETE as RISK_DELETE } from "@/app/api/v1/risks/[id]/route";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { deleteGesAction } from "@/shared/server/actions/pgr/ges";
import { deleteRiskAction } from "@/shared/server/actions/pgr/risks";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const shouldRun = !!APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

type Sql = ReturnType<typeof postgres>;

const mockedGate = jest.mocked(requireOfficeStaff);
const WORK_UNIT_U2 = "11111111-1111-1111-1111-1111111111a9";
const PGR_U2 = "11111111-1111-1111-1111-11111111e2e2";
const RESTRICTED = "collab_u1";
const OWNER = "owner_a";
const HASH = "b".repeat(64);

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
function restDelete(path: string, user: string, role: string) {
  return new NextRequest(`http://localhost/api/v1/${path}`, {
    method: "DELETE",
    headers: { "x-dev-tenant": "org_a", "x-dev-role": role, "x-dev-user": user },
  });
}

(shouldRun ? describe : describe.skip)(
  "Exclusão de GES/risco: PGR emitido e escopo do ator, conferidos no banco",
  () => {
    let admin: Sql;
    let runtime: Sql;
    let runtime2: Sql;

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
      runtime = postgres(String(APP_RUNTIME_URL), { max: 1, prepare: false });
      runtime2 = postgres(String(APP_RUNTIME_URL), { max: 1, prepare: false });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });
    afterAll(async () => {
      await runtime.end({ timeout: 5 });
      await runtime2.end({ timeout: 5 });
      await admin.end({ timeout: 5 });
      delete process.env.DEV_API_AUTH_BYPASS;
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin`insert into users (id, email) values
        (${OWNER}, 'owner-a@example.test'), (${RESTRICTED}, 'collab-u1@example.test')`;
      await admin`insert into org_memberships (org_id, user_id, role) values
        ('org_a', ${OWNER}, 'owner'), ('org_a', ${RESTRICTED}, 'collaborator')`;
      await admin`insert into work_units (id, org_id, company_id, name, description)
        values (${WORK_UNIT_U2}, 'org_a', ${I.companyA}, 'WU A2', 'segunda unidade')`;
      // Colaborador restrito à unidade U1 (a do GES A).
      await admin`insert into member_access_scopes (org_id, user_id, company_id, work_unit_id, area, granted_by)
        values ('org_a', ${RESTRICTED}, ${I.companyA}, ${I.workUnitA}, 'safety', ${OWNER})`;
      // PGR da unidade U2 que reaproveita o GES A (unidade U1), legítimo: mesma empresa.
      await admin`insert into pgr (id, org_id, company_id, work_unit_id, issued_at)
        values (${PGR_U2}, 'org_a', ${I.companyA}, ${WORK_UNIT_U2}, '2026-11-01')`;
      await admin`insert into pgr_ges (org_id, pgr_id, ges_id) values ('org_a', ${PGR_U2}, ${I.gesA})`;
      mockedGate.mockReset();
      mockedGate.mockResolvedValue({
        userId: RESTRICTED,
        tenantId: "org_a",
        plan: "free",
        role: "collaborator",
      });
    });

    const publishU2 = () =>
      admin`update pgr set published_at = now() where id = ${PGR_U2}`;
    const gesDeleted = async () =>
      (await admin`select deleted_at from ges where id = ${I.gesA}`)[0].deleted_at !==
      null;
    const riskDeleted = async () =>
      (await admin`select deleted_at from risks where id = ${I.riskA}`)[0].deleted_at !==
      null;

    async function asActor<T>(
      actor: string | null,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) {
      return runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        if (actor) await tx`select set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      });
    }
    const settle = <T>(p: Promise<T>) =>
      p.then(
        (value) => ({ ok: true as const, value }),
        (e: { code?: string; message?: string; constraint_name?: string }) => ({
          ok: false as const,
          code: e.code,
          constraint: e.constraint_name,
        }),
      );

    it("pré-condição: o colaborador restrito não enxerga o PGR de U2, mas enxerga o GES A", async () => {
      const seen = await asActor(RESTRICTED, async (tx) => ({
        pgr: await tx`select id from pgr where id = ${PGR_U2}`,
        ges: await tx`select id from ges where id = ${I.gesA}`,
      }));
      expect(seen.pgr).toHaveLength(0);
      expect(seen.ges).toHaveLength(1);
    });

    describe("GES em PGR emitido de outra unidade (fora do escopo do ator)", () => {
      beforeEach(publishU2);

      it("Server Action: excluir o GES e o risco é recusado (ALREADY_SIGNED) e nada muda", async () => {
        const ges = await deleteGesAction(I.gesA);
        const risk = await deleteRiskAction(I.riskA);

        expect(ges.ok ? null : ges.error.code).toBe("ALREADY_SIGNED");
        expect(risk.ok ? null : risk.error.code).toBe("ALREADY_SIGNED");
        expect(await gesDeleted()).toBe(false);
        expect(await riskDeleted()).toBe(false);
      });

      it("REST: DELETE /api/v1/ges/{id} e /api/v1/risks/{id} devolvem 409", async () => {
        const ges = await GES_DELETE(
          restDelete(`ges/${I.gesA}`, RESTRICTED, "collaborator"),
          idCtx(I.gesA),
        );
        const risk = await RISK_DELETE(
          restDelete(`risks/${I.riskA}`, RESTRICTED, "collaborator"),
          idCtx(I.riskA),
        );

        expect(ges.status).toBe(409);
        expect(risk.status).toBe(409);
        expect(await gesDeleted()).toBe(false);
        expect(await riskDeleted()).toBe(false);
      });

      it("SQL direto como app_runtime: as RPCs recusam para o ator restrito, o owner e sem ator", async () => {
        for (const actor of [RESTRICTED, OWNER, null]) {
          const risk = await settle(
            asActor(
              actor,
              (tx) => tx`select public.soft_delete_risk('org_a', ${I.riskA}::uuid)`,
            ),
          );
          const ges = await settle(
            asActor(
              actor,
              (tx) => tx`select public.soft_delete_ges('org_a', ${I.gesA}::uuid)`,
            ),
          );
          expect({ actor, risk, ges }).toEqual({
            actor,
            risk: { ok: false, code: "23514", constraint: "pgr_issued_inventory_guard" },
            ges: { ok: false, code: "23514", constraint: "pgr_issued_inventory_guard" },
          });
        }
        expect(await gesDeleted()).toBe(false);
        expect(await riskDeleted()).toBe(false);
      });

      it("SQL direto: marcar deleted_at sem a RPC continua recusado pela RLS", async () => {
        const direct = await settle(
          asActor(
            RESTRICTED,
            (tx) => tx`update ges set deleted_at = now() where id = ${I.gesA}`,
          ),
        );
        expect(direct.ok).toBe(false);
        expect(await gesDeleted()).toBe(false);
      });
    });

    describe("estados de emissão além da publicação (mesma regra de isPgrIssued)", () => {
      const deleteRiskAsOwner = () =>
        settle(
          asActor(
            OWNER,
            (tx) =>
              tx`select public.soft_delete_risk('org_a', ${I.riskA}::uuid) as deleted`,
          ),
        );

      it("assinatura concluída (último pedido assinado) trava", async () => {
        await admin`insert into signature_requests (org_id, target_type, target_id, token_hash, payload, status, expires_at, used_at)
          values ('org_a', 'pgr', ${PGR_U2}, ${"tok-" + HASH}, '{}'::jsonb, 'signed', now() + interval '1 day', now())`;
        expect(await deleteRiskAsOwner()).toMatchObject({ ok: false, code: "23514" });
      });

      it("pedido de assinatura só pendente não trava", async () => {
        await admin`insert into signature_requests (org_id, target_type, target_id, token_hash, payload, status, expires_at)
          values ('org_a', 'pgr', ${PGR_U2}, ${"tok-" + HASH}, '{}'::jsonb, 'pending', now() + interval '1 day')`;
        expect(await deleteRiskAsOwner()).toEqual({
          ok: true,
          value: [{ deleted: true }],
        });
      });

      async function approveU2() {
        await admin`insert into pgr_document_approvals (org_id, pgr_id, kind, actor, reason)
          values ('org_a', ${PGR_U2}, 'required', ${OWNER}, 'Revisão exigida (fictício).')`;
        const [assigned] = await admin<{ id: string }[]>`
          insert into pgr_document_approvals (org_id, pgr_id, kind, actor, reason, author_user_id, reviewer_user_id, reviewer_identity)
          values ('org_a', ${PGR_U2}, 'assigned', ${OWNER}, 'Designação (fictício).', ${OWNER}, ${RESTRICTED}, '{}'::jsonb)
          returning id`;
        await admin`insert into pgr_document_approvals (org_id, pgr_id, kind, actor, assignment_id, author_user_id, reviewer_user_id, snapshot_sha256, template_sha256)
          values ('org_a', ${PGR_U2}, 'approved', ${RESTRICTED}, ${assigned.id}, ${OWNER}, ${RESTRICTED}, ${HASH}, ${HASH})`;
        return assigned.id;
      }

      it("parecer aprovado da designação em vigor trava; revogada a designação, deixa de travar", async () => {
        const assignment = await approveU2();
        expect(await deleteRiskAsOwner()).toMatchObject({ ok: false, code: "23514" });

        await admin`insert into pgr_document_approvals (org_id, pgr_id, kind, actor, assignment_id, reason)
          values ('org_a', ${PGR_U2}, 'revoked', ${OWNER}, ${assignment}, 'Revogada (fictício).')`;
        expect(await deleteRiskAsOwner()).toEqual({
          ok: true,
          value: [{ deleted: true }],
        });
      });
    });

    describe("escopo do ator e reaproveitamento legítimo", () => {
      it("GES em PGR em rascunho de unidade fora do escopo: o ator restrito não exclui (FORBIDDEN, 403, 42501)", async () => {
        const action = await deleteGesAction(I.gesA);
        const riskAction = await deleteRiskAction(I.riskA);
        const rest = await GES_DELETE(
          restDelete(`ges/${I.gesA}`, RESTRICTED, "collaborator"),
          idCtx(I.gesA),
        );
        const sqlDirect = await settle(
          asActor(
            RESTRICTED,
            (tx) => tx`select public.soft_delete_ges('org_a', ${I.gesA}::uuid)`,
          ),
        );

        expect(action.ok ? null : action.error.code).toBe("FORBIDDEN");
        expect(riskAction.ok ? null : riskAction.error.code).toBe("FORBIDDEN");
        expect(rest.status).toBe(403);
        expect(sqlDirect).toEqual({
          ok: false,
          code: "42501",
          constraint: "pgr_out_of_scope_inventory_guard",
        });
        expect(await gesDeleted()).toBe(false);
        expect(await riskDeleted()).toBe(false);
      });

      it("o owner (escopo total) exclui o risco do GES que só está em rascunhos", async () => {
        mockedGate.mockResolvedValue({
          userId: OWNER,
          tenantId: "org_a",
          plan: "free",
          role: "owner",
        });
        const result = await deleteRiskAction(I.riskA);
        expect(result.ok).toBe(true);
        expect(await riskDeleted()).toBe(true);
      });

      it("o ator restrito exclui o risco quando todos os PGRs do GES estão no escopo dele", async () => {
        await admin`delete from pgr_ges where pgr_id = ${PGR_U2}`;
        const result = await deleteRiskAction(I.riskA);
        expect(result.ok).toBe(true);
        expect(await riskDeleted()).toBe(true);
      });

      it("reaproveitar o GES de U1 no PGR de U2 continua possível para quem tem as duas unidades", async () => {
        await admin`delete from pgr_ges where pgr_id = ${PGR_U2}`;
        const linked = await asActor(
          OWNER,
          (tx) =>
            tx`insert into pgr_ges (org_id, pgr_id, ges_id) values ('org_a', ${PGR_U2}, ${I.gesA}) returning id`,
        );
        expect(linked).toHaveLength(1);
      });
    });

    describe("concorrência: exclusão e publicação do PGR", () => {
      it("a exclusão espera a publicação em curso e, publicada, recusa (sem janela entre conferir e excluir)", async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        let published!: () => void;
        const updated = new Promise<void>((resolve) => (published = resolve));
        const publishing = runtime2.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true)`;
          await tx`update pgr set published_at = now() where id = ${PGR_U2}`;
          published();
          await gate;
        });
        await updated;

        let finished = false;
        const deleting = settle(
          asActor(
            OWNER,
            (tx) => tx`select public.soft_delete_risk('org_a', ${I.riskA}::uuid)`,
          ),
        ).then((result) => {
          finished = true;
          return result;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(finished).toBe(false);

        release();
        await publishing;
        expect(await deleting).toMatchObject({
          ok: false,
          code: "23514",
          constraint: "pgr_issued_inventory_guard",
        });
        expect(await riskDeleted()).toBe(false);
      });

      it("excluída antes da publicação, a publicação espera e o risco já não está no inventário", async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        let deletedSignal!: () => void;
        const deletedNow = new Promise<void>((resolve) => (deletedSignal = resolve));
        const deleting = runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true)`;
          await tx`select set_config('app.current_actor', ${OWNER}, true)`;
          const [row] = await tx<{ deleted: boolean }[]>`
            select public.soft_delete_risk('org_a', ${I.riskA}::uuid) as deleted`;
          deletedSignal();
          await gate;
          return row.deleted;
        });
        await deletedNow;

        let finished = false;
        const publishing = runtime2
          .begin(async (tx) => {
            await tx`select set_config('app.current_org', 'org_a', true)`;
            await tx`update pgr set published_at = now() where id = ${PGR_U2}`;
          })
          .then(() => (finished = true));
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(finished).toBe(false);

        release();
        expect(await deleting).toBe(true);
        await publishing;
        expect(await riskDeleted()).toBe(true);
      });
    });
  },
);
