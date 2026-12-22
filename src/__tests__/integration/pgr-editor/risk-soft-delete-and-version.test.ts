import { randomUUID } from "node:crypto";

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
import { POST as GES_VERSION } from "@/app/api/v1/ges/[id]/versions/route";
import { DELETE as PGR_DELETE } from "@/app/api/v1/pgr/[id]/route";
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { createGesVersionAction, deleteGesAction } from "@/shared/server/actions/pgr/ges";
import { previewGesCopyAction } from "@/shared/server/actions/pgr/ges-copy";
import { getPgrConsolidatedAction } from "@/shared/server/actions/pgr/pgr-consolidated";
import { deletePgrAction } from "@/shared/server/actions/pgr/pgr";
import {
  deleteRiskAction,
  getRiskAction,
  getRiskDependentsAction,
  listRisksAction,
} from "@/shared/server/actions/pgr/risks";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS } from "../_helpers/pgr-seed";

const APP_RUNTIME_URL = process.env.INTEGRATION_APP_RUNTIME_URL;
const ADMIN_URL = process.env.INTEGRATION_DATABASE_URL;
const shouldRun = !!APP_RUNTIME_URL && !!ADMIN_URL;

type Sql = ReturnType<typeof postgres>;

const mockedGate = jest.mocked(requireOfficeStaff);
const PGR_2 = PGR_IDS.pgrA2;
const EXTRA_RISK = "11111111-1111-1111-1111-1111111111f1";
const DELETED_RISK = "11111111-1111-1111-1111-1111111111f2";
const HASH = "a".repeat(64);
const MACHINE_CATEGORY = "11111111-1111-1111-1111-1111111111f7";
const MACHINE_CATALOG = "11111111-1111-1111-1111-1111111111f8";

function asOwner(tenantId: string) {
  mockedGate.mockResolvedValue({ userId: "u", tenantId, plan: "free", role: "owner" });
}

function restRequest(method: string) {
  return new NextRequest("http://localhost/api/v1", {
    method,
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": "org_a",
      "x-dev-role": "owner",
    },
  });
}

const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

(shouldRun ? describe : describe.skip)(
  "Exclusão lógica de risco e nova versão do GES",
  () => {
    let admin: Sql;
    let runtime: Sql;

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
      runtime = postgres(String(APP_RUNTIME_URL), { max: 1, prepare: false });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });
    afterAll(async () => {
      await runtime.end({ timeout: 5 });
      await admin.end({ timeout: 5 });
      delete process.env.DEV_API_AUTH_BYPASS;
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      mockedGate.mockReset();
      asOwner("org_a");
    });

    async function addPgr2(published: boolean) {
      await admin`
        insert into public.pgr (id, org_id, company_id, work_unit_id, issued_at, published_at)
        values (${PGR_2}, 'org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, '2026-11-01',
          ${published ? new Date() : null})`;
      await admin`
        insert into public.pgr_ges (org_id, pgr_id, ges_id)
        values ('org_a', ${PGR_2}, ${PGR_IDS.gesA})`;
    }

    async function signature(status: string, expiresIn: string, createdAgo: string) {
      await admin`
        insert into public.signature_requests
          (org_id, target_type, target_id, token_hash, payload, status, expires_at, created_at)
        values ('org_a', 'pgr', ${PGR_2}, ${randomUUID()}, '{}', ${status},
          now() + ${expiresIn}::interval, now() - ${createdAgo}::interval)`;
    }

    async function approvalEvent(
      kind: string,
      extra: { assignmentId?: string; decisionId?: string; issueId?: string },
    ) {
      const [row] = await admin<{ id: string }[]>`
        insert into public.pgr_document_approvals
          (org_id, pgr_id, kind, assignment_id, decision_id, cancelled_issue_id,
           author_user_id, reviewer_user_id, reviewer_identity, snapshot_sha256,
           template_sha256, actor, reason)
        values ('org_a', ${PGR_2}, ${kind}, ${extra.assignmentId ?? null},
          ${extra.decisionId ?? null}, ${extra.issueId ?? null},
          ${kind === "revoked" || kind === "issue_cancelled" ? null : "autor"},
          ${kind === "revoked" || kind === "issue_cancelled" ? null : "revisor"},
          ${kind === "assigned" ? "{}" : null}::jsonb,
          ${kind === "approved" ? HASH : null}, ${kind === "approved" ? HASH : null},
          'owner', 'motivo')
        returning id`;
      return row.id;
    }

    async function approve() {
      await approvalEvent("required", {});
      const assignmentId = await approvalEvent("assigned", {});
      const decisionId = await approvalEvent("approved", { assignmentId });
      return { assignmentId, decisionId };
    }

    async function issue(assignmentId: string, decisionId: string) {
      const documentId = randomUUID();
      await admin`
        insert into public.documents
          (id, org_id, document_group_id, name, doc_type, version, status, storage_path,
           size_bytes, related_entity_type, related_entity_id)
        values (${documentId}, 'org_a', ${randomUUID()}, 'PGR', 'PGR', 1, 'ready',
          ${`org_a/${documentId}.pdf`}, 10, 'pgr', ${PGR_2})`;
      const [row] = await admin<{ id: string }[]>`
        insert into public.pgr_document_approvals
          (org_id, pgr_id, kind, assignment_id, decision_id, document_id, file_sha256,
           snapshot_sha256, template_sha256, snapshot, actor)
        values ('org_a', ${PGR_2}, 'issued', ${assignmentId}, ${decisionId}, ${documentId},
          ${HASH}, ${HASH}, ${HASH}, '{}'::jsonb, 'owner')
        returning id`;
      return row.id;
    }

    const blockingStates: [string, () => Promise<void>][] = [
      ["PGR assinado", () => signature("signed", "1 day", "0 seconds")],
      [
        "PGR publicado",
        async () => {
          await admin`update public.pgr set published_at = now() where id = ${PGR_2}`;
        },
      ],
      [
        "parecer aprovado vigente",
        async () => {
          await approve();
        },
      ],
      [
        "emissão final, mesmo com o parecer revogado depois",
        async () => {
          const { assignmentId, decisionId } = await approve();
          await issue(assignmentId, decisionId);
          await approvalEvent("revoked", { assignmentId });
        },
      ],
    ];

    const releasingStates: [string, () => Promise<void>][] = [
      ["assinatura expirada", () => signature("pending", "-1 day", "2 days")],
      [
        "assinatura cancelada depois de uma concluída",
        async () => {
          await signature("signed", "1 day", "2 days");
          await signature("cancelled", "1 day", "1 day");
        },
      ],
      [
        "parecer aprovado e depois revogado",
        async () => {
          const { assignmentId } = await approve();
          await approvalEvent("revoked", { assignmentId });
        },
      ],
      [
        "emissão cancelada com o parecer revogado",
        async () => {
          const { assignmentId, decisionId } = await approve();
          const issueId = await issue(assignmentId, decisionId);
          await approvalEvent("issue_cancelled", { issueId });
          await approvalEvent("revoked", { assignmentId });
        },
      ],
    ];

    async function liveRiskCount(id: string): Promise<number> {
      const [row] = await admin<{ n: number }[]>`
        select count(*)::int as n from public.risks where id = ${id} and deleted_at is null`;
      return row.n;
    }

    async function runtimeCount(table: string, riskId: string): Promise<number> {
      return runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true)`;
        const [row] = await tx.unsafe<{ n: number }[]>(
          `select count(*)::int as n from public.${table} where risk_id = '${riskId}'`,
        );
        return row.n;
      });
    }

    async function adminCount(table: string, riskId: string): Promise<number> {
      const [row] = await admin.unsafe<{ n: number }[]>(
        `select count(*)::int as n from public.${table} where risk_id = '${riskId}'`,
      );
      return row.n;
    }

    describe("quando o PGR conta como emitido", () => {
      it.each(blockingStates)("%s bloqueia a exclusão do risco", async (_name, setup) => {
        await addPgr2(false);
        await setup();

        const result = await deleteRiskAction(PGR_IDS.riskA);

        expect(result.ok).toBe(false);
        expect(result.ok ? null : result.error.code).toBe("ALREADY_SIGNED");
        expect(await liveRiskCount(PGR_IDS.riskA)).toBe(1);
      });

      it.each(releasingStates)("%s não bloqueia", async (_name, setup) => {
        await addPgr2(false);
        await setup();

        const result = await deleteRiskAction(PGR_IDS.riskA);

        expect(result.ok).toBe(true);
        expect(await liveRiskCount(PGR_IDS.riskA)).toBe(0);
      });
    });

    describe("exclusão lógica", () => {
      it("esconde o risco e os filhos do app_runtime e guarda tudo para o administrador", async () => {
        await admin`
          insert into public.ergonomic_evaluations (org_id, risk_id)
          values ('org_a', ${PGR_IDS.riskA})`;

        const result = await deleteRiskAction(PGR_IDS.riskA);

        expect(result.ok).toBe(true);
        const listed = await listRisksAction({});
        expect(listed.ok && listed.data.rows.map((row) => row.id)).toEqual([]);
        const found = await getRiskAction(PGR_IDS.riskA);
        expect(found.ok ? null : found.error.code).toBe("NOT_FOUND");
        const consolidated = await getPgrConsolidatedAction(PGR_IDS.pgrA);
        const consolidatedIds = consolidated.ok
          ? consolidated.data.ges.flatMap((ges) => ges.risks.map((risk) => risk.id))
          : [PGR_IDS.riskA];
        expect(consolidatedIds).toEqual([]);
        const preview = await previewGesCopyAction(PGR_IDS.gesA);
        expect(preview.ok && preview.data.riskCount).toBe(0);
        expect(preview.ok && preview.data.measureCount).toBe(0);

        for (const table of [
          "risk_assessments",
          "control_measures",
          "epi_risk",
          "ergonomic_evaluations",
        ]) {
          expect(await runtimeCount(table, PGR_IDS.riskA)).toBe(0);
          expect(await adminCount(table, PGR_IDS.riskA)).toBe(1);
        }
        const [row] = await admin<
          { deleted_at: Date | null; deleted_by: string | null }[]
        >`
          select deleted_at, deleted_by from public.risks where id = ${PGR_IDS.riskA}`;
        expect(row.deleted_at).not.toBeNull();
        expect(row.deleted_by).toBe("u");
      });

      it("excluir de novo devolve NOT_FOUND", async () => {
        await deleteRiskAction(PGR_IDS.riskA);

        const again = await deleteRiskAction(PGR_IDS.riskA);

        expect(again.ok ? null : again.error.code).toBe("NOT_FOUND");
      });

      it("outra organização não exclui o risco", async () => {
        asOwner("org_b");

        const result = await deleteRiskAction(PGR_IDS.riskA);

        expect(result.ok ? null : result.error.code).toBe("NOT_FOUND");
        expect(await liveRiskCount(PGR_IDS.riskA)).toBe(1);
      });

      it("soft_delete_risk com a organização de outra sessão devolve falso", async () => {
        const fromOtherSession = await runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_b', true)`;
          const [row] = await tx<{ ok: boolean }[]>`
            select public.soft_delete_risk('org_a', ${PGR_IDS.riskA}::uuid) as ok`;
          return row.ok;
        });
        const forOtherOrg = await runtime.begin(async (tx) => {
          await tx`select set_config('app.current_org', 'org_a', true)`;
          const [row] = await tx<{ ok: boolean }[]>`
            select public.soft_delete_risk('org_b', ${PGR_IDS.riskA}::uuid) as ok`;
          return row.ok;
        });

        expect(fromOtherSession).toBe(false);
        expect(forOtherOrg).toBe(false);
        expect(await liveRiskCount(PGR_IDS.riskA)).toBe(1);
      });
    });

    describe("efeitos da exclusão fora do risco", () => {
      it("desliga o fator psicossocial do risco excluído, para poder registrar de novo", async () => {
        await admin.unsafe(`
          insert into public.psychosocial_campaigns
            (id, org_id, company_id, work_unit_id, name, status, public_token, starts_at, ends_at)
          values ('11111111-1111-1111-1111-1111111111f5','org_a','${PGR_IDS.companyA}',
            '${PGR_IDS.workUnitA}','Clima','closed','tok-soft-del','2026-01-01','2026-03-31');
          insert into public.psychosocial_risks (id, org_id, campaign_id, factor, level, risk_id)
          values ('11111111-1111-1111-1111-1111111111f6','org_a',
            '11111111-1111-1111-1111-1111111111f5','Ritmo de trabalho',3,'${PGR_IDS.riskA}');
        `);

        const result = await deleteRiskAction(PGR_IDS.riskA);

        expect(result.ok).toBe(true);
        const [factor] = await admin<{ risk_id: string | null }[]>`
          select risk_id from public.psychosocial_risks
          where id = '11111111-1111-1111-1111-1111111111f6'`;
        expect(factor.risk_id).toBeNull();
      });

      it("dentro do próprio PGR emitido, o diálogo já mostra o bloqueio", async () => {
        await admin`delete from public.pgr_ges where pgr_id = ${PGR_IDS.pgrA}`;
        await addPgr2(true);

        const result = await getRiskDependentsAction(PGR_IDS.riskA, PGR_2);

        expect(result.ok && result.data.issuedPgrs).toHaveLength(1);
      });
    });

    describe("nova versão do GES", () => {
      async function seedVersionFixtures() {
        await admin`
          insert into public.risks
            (id, org_id, ges_id, agent_type, description, noxious_agent_code,
             measurement_unit, concentration_intensity)
          values (${EXTRA_RISK}, 'org_a', ${PGR_IDS.gesA}, 'physical', 'Calor',
            '01.01.001', 'celsius', '28.5')`;
        await admin`
          insert into public.risks (id, org_id, ges_id, agent_type, description, deleted_at)
          values (${DELETED_RISK}, 'org_a', ${PGR_IDS.gesA}, 'chemical', 'Já excluído', now())`;
        await admin`
          insert into public.risk_assessments
            (org_id, risk_id, criterion, probability, severity, risk_level, assessed_at)
          values ('org_a', ${PGR_IDS.riskA}, 'qualitative', 2, 2, 4, '2025-02-02')`;
        await admin`
          insert into public.ergonomic_evaluations (org_id, risk_id)
          values ('org_a', ${PGR_IDS.riskA})`;
        await admin`
          insert into public.categories (id, org_id, type, name)
          values (${MACHINE_CATEGORY}, 'org_a', 'machine', 'Serra')`;
        await admin`
          insert into public.epi_catalog (id, org_id, type, category_id, name)
          values (${MACHINE_CATALOG}, 'org_a', 'machine', ${MACHINE_CATEGORY}, 'Serra fictícia')`;
        await admin`
          insert into public.machine_installations
            (org_id, company_id, work_unit_id, ges_id, catalog_id, catalog_name, mode,
             quantity, description, created_by, updated_by)
          values ('org_a', ${PGR_IDS.companyA}, ${PGR_IDS.workUnitA}, ${PGR_IDS.gesA},
            ${MACHINE_CATALOG}, 'Serra fictícia', 'group', 2, 'Bancada', 'seed', 'seed')`;
      }

      async function newGesChildren(gesId: string) {
        const [row] = await admin<
          {
            risks: number;
            assessments: number;
            measures: number;
            epis: number;
            evaluations: number;
            links: number;
            machines: number;
          }[]
        >`
          select
            (select count(*)::int from public.risks where ges_id = ${gesId}) as risks,
            (select count(*)::int from public.risk_assessments a
              join public.risks r on r.id = a.risk_id where r.ges_id = ${gesId}) as assessments,
            (select count(*)::int from public.control_measures c
              join public.risks r on r.id = c.risk_id where r.ges_id = ${gesId}) as measures,
            (select count(*)::int from public.epi_risk e
              join public.risks r on r.id = e.risk_id where r.ges_id = ${gesId}) as epis,
            (select count(*)::int from public.ergonomic_evaluations v
              join public.risks r on r.id = v.risk_id where r.ges_id = ${gesId}) as evaluations,
            (select count(*)::int from public.ges_job_roles where ges_id = ${gesId}) as links,
            (select coalesce(sum(quantity), 0)::int from public.machine_installations
              where ges_id = ${gesId}) as machines`;
        return row;
      }

      it("copia tudo, troca só nos PGRs em rascunho e deixa o emitido com o GES antigo", async () => {
        await addPgr2(true);
        await seedVersionFixtures();

        const result = await createGesVersionAction(PGR_IDS.gesA);

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.data.replacedInPgrs).toBe(1);
        const newId = result.data.id;
        expect(newId).not.toBe(PGR_IDS.gesA);

        const [created] = await admin<{ name: string; company_id: string }[]>`
          select name, company_id from public.ges where id = ${newId}`;
        expect(created).toEqual({ name: "GES A", company_id: PGR_IDS.companyA });
        expect(await newGesChildren(newId)).toEqual({
          risks: 2,
          assessments: 2,
          measures: 1,
          epis: 1,
          evaluations: 1,
          links: 1,
          machines: 2,
        });
        expect((await newGesChildren(PGR_IDS.gesA)).machines).toBe(2);
        const [copiedRisk] = await admin<
          {
            noxious_agent_code: string | null;
            measurement_unit: string | null;
            concentration_intensity: string | null;
          }[]
        >`
          select noxious_agent_code, measurement_unit, concentration_intensity
          from public.risks where ges_id = ${newId} and description = 'Calor'`;
        expect(copiedRisk).toEqual({
          noxious_agent_code: "01.01.001",
          measurement_unit: "celsius",
          concentration_intensity: "28.5",
        });
        const [link] = await admin<{ worker_count: number; job_role_id: string }[]>`
          select worker_count, job_role_id from public.ges_job_roles where ges_id = ${newId}`;
        expect(link).toEqual({ worker_count: 3, job_role_id: PGR_IDS.jobRoleA });

        const swaps = await admin<{ pgr_id: string; ges_id: string }[]>`
          select pgr_id, ges_id from public.pgr_ges
          where pgr_id in (${PGR_IDS.pgrA}, ${PGR_2}) order by pgr_id`;
        expect(swaps).toEqual([
          { pgr_id: PGR_IDS.pgrA, ges_id: newId },
          { pgr_id: PGR_2, ges_id: PGR_IDS.gesA },
        ]);
        expect(await liveRiskCount(PGR_IDS.riskA)).toBe(1);
        expect(await liveRiskCount(EXTRA_RISK)).toBe(1);

        const issued = await getPgrConsolidatedAction(PGR_2);
        const issuedIds = issued.ok
          ? issued.data.ges.flatMap((ges) => ges.risks.map((risk) => risk.id)).sort()
          : [];
        expect(issuedIds).toEqual([PGR_IDS.riskA, EXTRA_RISK].sort());
        const draft = await getPgrConsolidatedAction(PGR_IDS.pgrA);
        const draftIds = draft.ok
          ? draft.data.ges.flatMap((ges) => ges.risks.map((risk) => risk.id))
          : [];
        expect(draftIds).toHaveLength(2);
        expect(draftIds).not.toContain(PGR_IDS.riskA);
        expect(draftIds).not.toContain(EXTRA_RISK);
      });

      it("sem PGR emitido, troca em todos os rascunhos", async () => {
        const result = await createGesVersionAction(PGR_IDS.gesA);

        expect(result.ok && result.data.replacedInPgrs).toBe(1);
      });

      it("outra organização recebe NOT_FOUND e nada é criado", async () => {
        asOwner("org_b");

        const result = await createGesVersionAction(PGR_IDS.gesA);

        expect(result.ok ? null : result.error.code).toBe("NOT_FOUND");
        const [{ n }] = await admin<{ n: number }[]>`
          select count(*)::int as n from public.ges where org_id = 'org_a'`;
        expect(n).toBe(1);
      });

      it("id malformado recebe NOT_FOUND", async () => {
        const result = await createGesVersionAction("abc");

        expect(result.ok ? null : result.error.code).toBe("NOT_FOUND");
      });

      it("POST /api/v1/ges/{id}/versions devolve 201", async () => {
        const response = await GES_VERSION(restRequest("POST"), idCtx(PGR_IDS.gesA));

        expect(response.status).toBe(201);
        const body = await response.json();
        expect(body.replacedInPgrs).toBe(1);
        expect(typeof body.id).toBe("string");
      });
    });

    describe("excluir GES e PGR emitidos", () => {
      it("GES em PGR emitido recusa a exclusão pela ação e pela API", async () => {
        await addPgr2(true);

        const action = await deleteGesAction(PGR_IDS.gesA);
        const rest = await GES_DELETE(restRequest("DELETE"), idCtx(PGR_IDS.gesA));

        expect(action.ok ? null : action.error.code).toBe("ALREADY_SIGNED");
        expect(rest.status).toBe(409);
        const rows = await admin`select id from public.ges where id = ${PGR_IDS.gesA}`;
        expect(rows).toHaveLength(1);
      });

      it("GES só em rascunho continua podendo ser excluído", async () => {
        const result = await deleteGesAction(PGR_IDS.gesA);

        expect(result.ok).toBe(true);
      });

      it("PGR emitido recusa a exclusão pela ação e pela API", async () => {
        await addPgr2(true);

        const action = await deletePgrAction(PGR_2);
        const rest = await PGR_DELETE(restRequest("DELETE"), idCtx(PGR_2));

        expect(action.ok ? null : action.error.code).toBe("ALREADY_SIGNED");
        expect(rest.status).toBe(409);
        const rows = await admin`select id from public.pgr where id = ${PGR_2}`;
        expect(rows).toHaveLength(1);
      });

      it("PGR em rascunho continua podendo ser excluído", async () => {
        await addPgr2(false);

        const result = await deletePgrAction(PGR_2);

        expect(result.ok).toBe(true);
      });
    });
  },
);
