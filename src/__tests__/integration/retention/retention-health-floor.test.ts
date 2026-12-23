/**
 * NOB-110 (F2a, retenção, NR-7 7.6.1.1): registros de saúde têm guarda mínima de 240 meses a partir
 * do desligamento. Em `8d6d0c42` a política aceitava qualquer prazo de 1 a 1200 meses e qualquer
 * marco inicial para `health_records`, no app e no banco. Versão legada abaixo do piso não é
 * reescrita: a leitura a marca e usa o piso no cálculo e na trava de descarte (D2.11). Fictício.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
const mockStaff = jest.fn();
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: () => mockStaff(),
}));

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase } from "../_helpers/pgr-seed";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { runAsActor } from "@/shared/db/session-actor";
import {
  PROPOSED_RETENTION_TERMS,
  retentionTermsSha256,
  type RetentionTerms,
} from "@/shared/domains/retention/policy";
import {
  assertDiscardAuthorized,
  getRetentionPolicy,
  simulateRetention,
} from "@/shared/server/retention/retention-core";
import { recordRetentionPolicyVersionAction } from "@/shared/server/actions/retention/retention";
import * as policyRoute from "@/app/api/v1/retention-policy/route";

const enabled = !!process.env.INTEGRATION_APP_RUNTIME_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const acting = <T>(ctx: TenantContext, run: () => Promise<T>) =>
  runAsActor(ctx.userId, run);

const withHealth = (
  retentionMonths: number,
  startingPoint: RetentionTerms["categories"][number]["startingPoint"] = "employee_termination",
): RetentionTerms => ({
  ...PROPOSED_RETENTION_TERMS,
  categories: PROPOSED_RETENTION_TERMS.categories.map((c) =>
    c.category === "health_records" ? { ...c, retentionMonths, startingPoint } : c,
  ),
});
const approval = {
  approverName: "Responsável Fictício",
  approverRole: "Diretor",
  approvedOn: "2026-01-10",
  reference: "Ata fictícia 01/2026",
};
const approvedWith = (terms: RetentionTerms) => ({
  status: "approved" as const,
  terms,
  approval,
});

function request(method: string, body?: unknown) {
  return new NextRequest("http://localhost/api/v1/retention-policy", {
    method,
    headers: {
      "x-dev-tenant": "org_a",
      "x-dev-role": "owner",
      "x-dev-user": "owner",
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

(enabled ? describe : describe.skip)(
  "Retenção: piso de 240 meses para registros de saúde",
  () => {
    let admin: ReturnType<typeof postgres>;
    let runtime: ReturnType<typeof postgres>;
    const oldEnv = { ...process.env };

    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
      runtime = (await import("postgres")).default(
        String(process.env.INTEGRATION_APP_RUNTIME_URL),
        { max: 1, prepare: false },
      );
    });
    afterAll(async () => {
      process.env = oldEnv;
      await runtime.end({ timeout: 5 });
      await admin.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin.unsafe(`
      insert into users (id,email) values ('owner','owner@example.test');
      insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner');
    `);
      mockStaff.mockReset();
      mockStaff.mockResolvedValue(owner);
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });

    it("Action: 239 meses → VALIDATION; marco diferente do desligamento → VALIDATION; 240 → ok", async () => {
      const below = await recordRetentionPolicyVersionAction(
        approvedWith(withHealth(239)),
      );
      expect(below).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
      const wrongStart = await recordRetentionPolicyVersionAction(
        approvedWith(withHealth(300, "document_issue")),
      );
      expect(wrongStart).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
      const floor = await recordRetentionPolicyVersionAction(
        approvedWith(withHealth(240)),
      );
      expect(floor).toMatchObject({ ok: true, data: { version: 1 } });
      const above = await recordRetentionPolicyVersionAction(
        approvedWith(withHealth(480)),
      );
      expect(above).toMatchObject({ ok: true, data: { version: 2 } });
    });

    it("REST: POST abaixo do piso → 422", async () => {
      const res = await policyRoute.POST(request("POST", approvedWith(withHealth(120))));
      expect(res.status).toBe(422);
    });

    it("banco: INSERT direto do app_runtime abaixo do piso → 23514 retention_health_records_floor", async () => {
      const terms = withHealth(12);
      const outcome = await runtime
        .begin(async (tx) => {
          await tx`select set_config('app.current_org','org_a',true), set_config('app.current_actor','owner',true)`;
          await tx`insert into retention_policy_versions (org_id,status,terms,terms_sha256,recorded_by)
          values ('org_a','proposed',${tx.json(terms)},${retentionTermsSha256(terms)},'owner')`;
        })
        .then(
          () => "OK",
          (e: { code?: string; constraint_name?: string }) => ({
            code: e.code,
            constraint_name: e.constraint_name,
          }),
        );
      expect(outcome).toEqual({
        code: "23514",
        constraint_name: "retention_health_records_floor",
      });
    });

    it("legado: versão aprovada abaixo do piso é marcada, não é reescrita, e o cálculo usa o piso", async () => {
      const terms = withHealth(60);
      // Versão anterior à trava: gravada como dono com os gatilhos desligados na sessão.
      await admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`insert into retention_policy_versions (org_id,status,terms,terms_sha256,approver_name,
        approver_role,approved_on,approval_reference,recorded_by)
        values ('org_a','approved',${tx.json(terms)},${retentionTermsSha256(terms)},'Fictício','Diretor',
          '2025-01-10','Ata fictícia antiga','owner')`;
      });

      const policy = await acting(owner, () => getRetentionPolicy(owner));
      expect(policy.state).toMatchObject({
        status: "approved",
        healthRecordsBelowFloor: true,
      });

      const simulation = await acting(owner, () =>
        simulateRetention(owner, { employee_termination: "2000-01-31" }),
      );
      const health = simulation.rows.find((r) => r.category === "health_records")!;
      expect(health.retentionMonths).toBe(240);
      expect(health.eligibleOn).toBe("2020-01-31");
      expect(health.discard).toEqual({ allowed: false, reason: "below_normative_floor" });
      await expect(
        acting(owner, () =>
          assertDiscardAuthorized(owner, {
            category: "health_records",
            markers: { employee_termination: "2000-01-31" },
          }),
        ),
      ).rejects.toMatchObject({ code: "DISCARD_BLOCKED" });

      const [stored] =
        await admin`select terms -> 'categories' as categories from retention_policy_versions where org_id = 'org_a'`;
      const storedHealth = (
        stored.categories as { category: string; retentionMonths: number }[]
      ).find((c) => c.category === "health_records");
      expect(storedHealth?.retentionMonths).toBe(60);
    });
  },
);
