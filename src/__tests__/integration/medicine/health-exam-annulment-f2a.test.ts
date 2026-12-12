/**
 * NOB-110 (F2a): anulação auditada do exame no lugar da exclusão, e guarda do prontuário por
 * trabalhador (NR-7 7.6.1, 7.6.1.1; Lei 13.787/2018; Anexo V 4.1 e 5.4). Cobre app, REST (papéis,
 * outro tenant) e SQL direto como `app_runtime`. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import {
  annulHealthExam,
  listHealthExams,
  listLatestHealthExamsByEmployee,
  reinstateHealthExam,
  updateHealthExam,
} from "@/shared/db/repositories/health-exams";
import { getEmployeeHealthRecordGuard } from "@/shared/server/retention/health-record-guard-core";
import * as annulRoute from "@/app/api/v1/health-exams/[id]/annulment/route";
import * as reinstateRoute from "@/app/api/v1/health-exams/[id]/reinstatement/route";
import * as eventsRoute from "@/app/api/v1/health-exams/[id]/lifecycle-events/route";
import * as examRoute from "@/app/api/v1/health-exams/[id]/route";
import * as guardRoute from "@/app/api/v1/employees/[id]/health-record-guard/route";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const staff: TenantContext = { ...owner, userId: "staff", role: "collaborator" };

const EXAM = "bbbbbbbb-0000-4000-8000-0000000f2a11";
const PROC = "bbbbbbbb-0000-4000-8000-0000000f2a12";
const REASON = "Exame registrado em duplicidade (fictício).";

type Sql = ReturnType<typeof postgres>;

function req(
  url: string,
  role: string,
  method = "GET",
  body?: unknown,
  tenant = "org_a",
  user = role === "owner" ? "owner" : "staff",
) {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: {
      "x-dev-tenant": tenant,
      "x-dev-role": role,
      "x-dev-user": user,
      "content-type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });

(enabled ? describe : describe.skip)(
  "F2a: anulação do exame e guarda por trabalhador",
  () => {
    let admin: Sql;
    let runtime: Sql;
    const oldEnv = { ...process.env };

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
      process.env = oldEnv;
      await runtime?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin`insert into users (id, email) values ('owner','owner@example.test'), ('staff','staff@example.test'), ('owner-b','b@example.test')`;
      await admin`insert into org_memberships (org_id, user_id, role) values ('org_a','owner','owner'), ('org_a','staff','collaborator'), ('org_b','owner-b','owner')`;
      // Exame com complementar disponível, sem ASO: anulável.
      await admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`insert into public.health_exams (id, org_id, employee_id, company_id, company_origin,
        exam_type, performed_at, aptitude, clinical_exam_modality)
        values (${EXAM}, 'org_a', ${I.employeeA}, ${I.companyA}, 'registered', 'periodic',
          '2026-09-10', 'fit', 'in_person')`;
        await tx`insert into public.health_exam_procedures (id, org_id, company_id, health_exam_id,
        procedure_code, performed_at, result_status, result_interpretation, created_by)
        values (${PROC}, 'org_a', ${I.companyA}, ${EXAM}, '0281', '2026-09-12', 'available', 'normal', 'owner')`;
      });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
    });

    const asRuntime = <T>(
      actor: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
      org = "org_a",
    ) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', ${org}, true), set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      });

    it("anula com motivo: some das listas e leitores ativos, fica com includeAnnulled e no histórico", async () => {
      const event = await annulHealthExam(staff, EXAM, REASON);
      expect(event).toMatchObject({
        action: "annulled",
        actorUserId: "staff",
        reason: REASON,
      });

      expect((await listHealthExams("org_a", {})).total).toBe(0);
      const all = await listHealthExams("org_a", { includeAnnulled: true });
      expect(all.rows.map((r) => [r.id, r.annulledAt instanceof Date])).toEqual([
        [EXAM, true],
      ]);
      expect(await listLatestHealthExamsByEmployee("org_a", [I.employeeA])).toEqual([]);
      const [row] =
        await admin`select annulled_by, annulment_reason from health_exams where id = ${EXAM}`;
      expect(row).toEqual({ annulled_by: "staff", annulment_reason: REASON });

      // Exame anulado não é editado; não anula duas vezes.
      await expect(
        updateHealthExam("org_a", EXAM, {
          employeeId: I.employeeA,
          doctorId: null,
          examType: "periodic",
          performedAt: "2026-09-10",
          validUntil: null,
          aptitude: "fit",
          clinicalExamModality: "in_person",
        } as never),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(annulHealthExam(staff, EXAM, REASON)).rejects.toMatchObject({
        code: "IN_USE",
      });
    });

    it("reativação: só owner; exame não anulado → VALIDATION", async () => {
      await expect(reinstateHealthExam(owner, EXAM, REASON)).rejects.toMatchObject({
        code: "VALIDATION",
      });
      await annulHealthExam(staff, EXAM, REASON);
      await expect(reinstateHealthExam(staff, EXAM, REASON)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      await expect(
        reinstateHealthExam(owner, EXAM, "Duplicidade não confirmada."),
      ).resolves.toMatchObject({ action: "reinstated", actorUserId: "owner" });
      expect((await listHealthExams("org_a", {})).total).toBe(1);
    });

    it("REST: anulação 201, cliente 403, outro tenant 404, reativação de colaborador 403, DELETE 409", async () => {
      const url = `/api/v1/health-exams/${EXAM}/annulment`;
      expect(
        (
          await annulRoute.POST(
            req(url, "client", "POST", { reason: REASON }),
            params(EXAM),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await annulRoute.POST(
            req(url, "owner", "POST", { reason: REASON }, "org_b", "owner-b"),
            params(EXAM),
          )
        ).status,
      ).toBe(404);
      expect(
        (
          await annulRoute.POST(
            req(url, "collaborator", "POST", { reason: "curto" }),
            params(EXAM),
          )
        ).status,
      ).toBe(422);
      const created = await annulRoute.POST(
        req(url, "collaborator", "POST", { reason: REASON }),
        params(EXAM),
      );
      expect(created.status).toBe(201);

      const reinstateUrl = `/api/v1/health-exams/${EXAM}/reinstatement`;
      expect(
        (
          await reinstateRoute.POST(
            req(reinstateUrl, "collaborator", "POST", { reason: REASON }),
            params(EXAM),
          )
        ).status,
      ).toBe(403);
      const events = await eventsRoute.GET(
        req(`/api/v1/health-exams/${EXAM}/lifecycle-events`, "collaborator"),
        params(EXAM),
      );
      expect(events.status).toBe(200);
      expect((await events.json()).map((e: { action: string }) => e.action)).toEqual([
        "annulled",
      ]);
      expect(
        (
          await eventsRoute.GET(
            req(
              `/api/v1/health-exams/${EXAM}/lifecycle-events`,
              "owner",
              "GET",
              undefined,
              "org_b",
              "owner-b",
            ),
            params(EXAM),
          )
        ).status,
      ).toBe(404);

      const del = await examRoute.DELETE(
        req(`/api/v1/health-exams/${EXAM}`, "owner", "DELETE"),
        params(EXAM),
      );
      expect(del.status).toBe(409);
      expect(
        Number(
          (await admin`select count(*)::int as n from health_exams where id = ${EXAM}`)[0]
            .n,
        ),
      ).toBe(1);
    });

    it("SQL direto (app_runtime): campos de anulação só pelo evento; anulado congela; histórico só inclusão", async () => {
      await expect(
        asRuntime(
          "owner",
          (tx) =>
            tx`update health_exams set annulled_at = now(), annulled_by = 'owner', annulment_reason = ${REASON} where id = ${EXAM}`,
        ),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "health_exam_annulment_via_event",
      });
      await expect(
        asRuntime(
          "owner",
          (tx) => tx`delete from health_exam_procedures where id = ${PROC}`,
        ),
      ).rejects.toMatchObject({
        code: "23503",
        constraint_name: "health_exam_procedures_in_use",
      });
      await expect(
        asRuntime("owner", (tx) => tx`delete from health_exams where id = ${EXAM}`),
      ).rejects.toMatchObject({ code: "42501" });
      // Ator forjado (diferente do da sessão) e escritório de outro tenant: RLS recusa.
      await expect(
        asRuntime(
          "owner",
          (
            tx,
          ) => tx`insert into health_record_lifecycle_events (org_id, company_id, entity_type, entity_id, action, reason, actor_user_id)
          values ('org_a', ${I.companyA}, 'health_exam', ${EXAM}, 'annulled', ${REASON}, 'staff')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        asRuntime(
          "owner",
          (
            tx,
          ) => tx`insert into health_record_lifecycle_events (org_id, company_id, entity_type, entity_id, action, reason, actor_user_id)
          values ('org_b', null, 'health_exam', ${EXAM}, 'annulled', ${REASON}, 'owner')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      // Colaborador não reativa nem por SQL.
      await annulHealthExam(staff, EXAM, REASON);
      await expect(
        asRuntime(
          "staff",
          (
            tx,
          ) => tx`insert into health_record_lifecycle_events (org_id, company_id, entity_type, entity_id, action, reason, actor_user_id)
          values ('org_a', ${I.companyA}, 'health_exam', ${EXAM}, 'reinstated', ${REASON}, 'staff')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        asRuntime(
          "owner",
          (tx) => tx`update health_exams set aptitude = 'unfit' where id = ${EXAM}`,
        ),
      ).rejects.toMatchObject({ code: "23514", constraint_name: "health_exam_annulled" });
      await expect(
        asRuntime(
          "owner",
          (
            tx,
          ) => tx`insert into health_exam_procedures (org_id, company_id, health_exam_id, procedure_code, performed_at, result_status, created_by)
          values ('org_a', ${I.companyA}, ${EXAM}, '0295', '2026-09-12', 'pending', 'owner')`,
        ),
      ).rejects.toMatchObject({ code: "23514", constraint_name: "health_exam_annulled" });
      await expect(
        asRuntime(
          "owner",
          (tx) => tx`update health_record_lifecycle_events set reason = 'x'`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        asRuntime("owner", (tx) => tx`delete from health_record_lifecycle_events`),
      ).rejects.toMatchObject({ code: "42501" });
      expect(
        Number(
          (
            await admin`select count(*)::int as n from health_record_lifecycle_events where entity_id = ${EXAM}`
          )[0].n,
        ),
      ).toBe(1);
    });

    it("guarda por trabalhador: ativo não começou; desligado calcula pelas bases; cliente 403; outro tenant 404", async () => {
      const active = await getEmployeeHealthRecordGuard(owner, I.employeeA);
      expect(active).toMatchObject({ status: "not_started", lastRecordOn: "2026-09-12" });

      await admin`update employees set status = 'dismissed', dismissal_date = '2026-10-31', birth_date = '1990-04-15' where id = ${I.employeeA}`;
      const dismissed = await getEmployeeHealthRecordGuard(owner, I.employeeA);
      // Radiação "desconhecida" conta como exposta (D2.3): máx(75 anos em 2065; +30 anos em 2056) e
      // cancerígeno +40 anos (2066) → 2066-10-31.
      expect(dismissed).toMatchObject({
        status: "computed",
        minimumUntil: "2066-10-31",
        pending: [],
      });
      expect(dismissed.bases.map((b) => b.reference)).toEqual([
        "NR-7 7.6.1.1",
        "Lei 13.787/2018 art. 6º",
        "NR-7 Anexo V 4.1",
        "NR-7 Anexo V 5.4",
      ]);

      await admin`update employees set birth_date = null where id = ${I.employeeA}`;
      expect(await getEmployeeHealthRecordGuard(owner, I.employeeA)).toMatchObject({
        status: "indeterminate",
        pending: ["Informe a data de nascimento."],
      });

      const url = `/api/v1/employees/${I.employeeA}/health-record-guard`;
      expect(
        (await guardRoute.GET(req(url, "collaborator"), params(I.employeeA))).status,
      ).toBe(200);
      expect((await guardRoute.GET(req(url, "client"), params(I.employeeA))).status).toBe(
        403,
      );
      expect(
        (
          await guardRoute.GET(
            req(url, "owner", "GET", undefined, "org_b", "owner-b"),
            params(I.employeeA),
          )
        ).status,
      ).toBe(404);
      // A função de última atividade só responde pelo tenant da sessão.
      await expect(
        asRuntime(
          "owner-b",
          (tx) =>
            tx`select public.health_record_last_activity('org_a', ${I.employeeA}::uuid)`,
          "org_b",
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });
  },
);
