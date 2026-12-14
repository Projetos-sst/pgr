/**
 * F6c1 (NOB-110, lacuna 1): dispensa do PCMSO (NR-01 1.8.6) contra Postgres efêmero. Só o owner
 * declara e revoga (servidor e RLS, com autoria); condição não atendida → 422 com a lista; GR
 * forjado e vigência forjada pelo SQL são recusados ou corrigidos pelo banco; histórico só de
 * inclusão (UPDATE/DELETE recusados); a dispensa não apaga exame nem PCMSO; isolamento entre
 * tenants e serviço desabilitado; cliente FORBIDDEN; avisos na conferência. Dados fictícios.
 */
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
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { createHealthExam } from "@/shared/db/repositories/health-exams";
import { registerMedicalRiskSource } from "@/shared/server/medicine/risk-source-core";
import { getAsoReadiness } from "@/shared/server/medicine/aso-core";
import { getPcmsoReadiness } from "@/shared/server/medicine/pcmso-readiness-core";
import {
  declarePcmsoExemption,
  getPcmsoExemption,
  revokePcmsoExemption,
} from "@/shared/server/medicine/pcmso-exemption-core";
import { todayInSaoPaulo } from "@/shared/dates";
import { GET, POST } from "@/app/api/v1/companies/[id]/pcmso-exemption/route";
import { POST as REVOKE } from "@/app/api/v1/companies/[id]/pcmso-exemption/revocations/route";
import { GET as HISTORY } from "@/app/api/v1/companies/[id]/pcmso-exemption/history/route";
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
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const DECLARATION = {
  companySize: "me",
  sizeEvidence: "Enquadramento fictício no Simples Nacional",
  digitalDeclarationOn: "2026-12-01",
  digitalDeclarationReference: "Protocolo fictício 123",
};

const req = (
  ctx: Pick<TenantContext, "tenantId" | "userId" | "role">,
  method = "GET",
  body?: unknown,
) =>
  new NextRequest("http://localhost/api/v1/companies/x/pcmso-exemption", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

(enabled ? describe : describe.skip)("F6c1 — dispensa do PCMSO (NOB-110)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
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
    process.env = originalEnv;
    await runtime?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_b','owner-b','owner')`;
    // ME de GR 1, com o único risco do GES de acidente (o 1.8.6 não o cita), validado.
    await admin`update companies set risk_grade = 1 where id = ${I.companyA}`;
    await admin`update risks set agent_type = 'accident', description = 'Queda no mesmo nível' where id = ${I.riskA}`;
    const source = await registerMedicalRiskSource(owner, I.companyA, {
      kind: "internal",
      pgrId: I.pgrA,
    });
    await admin`update medical_risk_entries set status='validated', reviewed_by='owner', reviewed_at=now() where source_id=${source.id}`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  const asRuntime = <T>(actor: string, fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_a', true)`;
      await tx`select set_config('app.current_actor', ${actor}, true)`;
      return fn(tx);
    }) as Promise<T>;

  it("owner declara (201) com autor, data, base e vigência do banco; situação em vigor; avisos na conferência", async () => {
    const before = await getPcmsoExemption(staff, I.companyA);
    expect(before.status).toBe("none");
    expect(before.conditions.map((c) => [c.key, c.met])).toEqual([
      ["size", false],
      ["risk_grade", true],
      ["digital_declaration", false],
      ["exposures", true],
    ]);
    const res = await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect(res.status).toBe(201);
    const created = await res.json();
    const today = todayInSaoPaulo();
    expect(created).toMatchObject({
      kind: "declared",
      companySize: "me",
      riskGradeSnapshot: 1,
      validFrom: today,
      declaredBy: "owner",
    });
    const [row] =
      await admin`select risk_basis_snapshot, valid_until::text from company_pcmso_exemption_declarations where id = ${created.id}`;
    expect(row.risk_basis_snapshot).toMatchObject({
      capturedOn: today,
      ges: [{ ges: "GES A", riskStatus: "validated", agentTypes: ["accident"] }],
    });
    expect(row.valid_until).toBe(created.validUntil);
    const view = await (await GET(req(staff), params(I.companyA))).json();
    expect(view).toMatchObject({ status: "in_force", exempt: true });
    expect(view.history).toHaveLength(1);

    const readiness = await getPcmsoReadiness(staff, I.companyA);
    expect(readiness.items.find((i) => i.code === "pcmso_exemption")).toMatchObject({
      severity: "warning",
    });
    // O coordenador ausente continua bloqueando o PCMSO como antes (a dispensa não tira bloqueio).
    expect(readiness.ready).toBe(false);

    const exam = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "periodic",
      performedAt: today,
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1]);
    const aso = await getAsoReadiness(staff, exam.id);
    const codes = aso.items.map((i) => i.code);
    expect(codes).toContain("pcmso_exempt");
    expect(codes).toContain("coordinator_missing");
  });

  it("colaborador e cliente: 403; RLS recusa inserção de não owner e autoria trocada (42501)", async () => {
    expect((await POST(req(staff, "POST", DECLARATION), params(I.companyA))).status).toBe(
      403,
    );
    expect(
      (
        await POST(
          req({ ...owner, role: "client" }, "POST", DECLARATION),
          params(I.companyA),
        )
      ).status,
    ).toBe(403);
    expect(
      (await GET(req({ ...owner, role: "client" }), params(I.companyA))).status,
    ).toBe(403);
    const insert = (actor: string, declaredBy: string) =>
      asRuntime(
        actor,
        (tx) =>
          tx`insert into company_pcmso_exemption_declarations (org_id, company_id, kind, company_size, size_evidence, digital_declaration_on, risk_grade_snapshot, risk_basis_snapshot, valid_from, valid_until, declared_by)
            values ('org_a', ${I.companyA}, 'declared', 'me', 'Evidência fictícia', '2026-12-01', 1, '{}'::jsonb, '2026-12-14', '2027-12-13', ${declaredBy})`,
      );
    await expect(insert("staff", "staff")).rejects.toMatchObject({ code: "42501" });
    await expect(insert("owner", "staff")).rejects.toMatchObject({ code: "42501" });
    expect(await admin`select id from company_pcmso_exemption_declarations`).toHaveLength(
      0,
    );
  });

  it("colaborador: 403 antes de conferir (inclusive com condição não atendida e corpo inválido)", async () => {
    await admin`update companies set risk_grade = 3 where id = ${I.companyA}`;
    expect((await POST(req(staff, "POST", DECLARATION), params(I.companyA))).status).toBe(
      403,
    );
    expect((await POST(req(staff, "POST", {}), params(I.companyA))).status).toBe(403);
    expect(
      (await REVOKE(req(staff, "POST", { reason: "curto" }), params(I.companyA))).status,
    ).toBe(403);
  });

  it("banco: declared_at forjado no futuro é trocado por now(); a revogação segue valendo", async () => {
    await declarePcmsoExemption(owner, I.companyA, DECLARATION);
    const [forged] = await asRuntime(
      "owner",
      (tx) =>
        tx`insert into company_pcmso_exemption_declarations (org_id, company_id, kind, reason, valid_from, declared_by, declared_at)
          values ('org_a', ${I.companyA}, 'revoked', 'Revogação com data forjada fictícia.', '2030-01-01', 'owner', '2030-01-01T12:00:00Z')
          returning declared_at, valid_from::text`,
    );
    expect(new Date(forged.declared_at).getUTCFullYear()).toBeLessThan(2030);
    expect(forged.valid_from).toBe(todayInSaoPaulo());
    await declarePcmsoExemption(owner, I.companyA, DECLARATION);
    expect((await getPcmsoExemption(staff, I.companyA)).status).toBe("in_force");
    await revokePcmsoExemption(owner, I.companyA, {
      reason: "Revogação fictícia final.",
    });
    expect((await getPcmsoExemption(staff, I.companyA)).status).toBe("revoked");
  });

  it("condição não atendida → 422 com a lista (GR 3; risco químico validado); nada gravado", async () => {
    await admin`update companies set risk_grade = 3 where id = ${I.companyA}`;
    const res = await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toContain("grau de risco 3");
    await admin`update companies set risk_grade = 2 where id = ${I.companyA}`;
    await admin`update medical_risk_entries set content = jsonb_set(content, '{agentType}', '"chemical"')`;
    await expect(
      declarePcmsoExemption(owner, I.companyA, DECLARATION),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringContaining("há risco químico validado no GES GES A"),
    });
    await expect(
      declarePcmsoExemption(owner, I.companyA, {
        ...DECLARATION,
        digitalDeclarationOn: "2999-01-01",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await admin`select id from company_pcmso_exemption_declarations`).toHaveLength(
      0,
    );
  });

  it("banco: GR forjado recusado (23514); vigência recalculada; UPDATE/DELETE recusados; revogar sem declaração recusado", async () => {
    const forged = (grade: number) =>
      asRuntime(
        "owner",
        (tx) =>
          tx`insert into company_pcmso_exemption_declarations (org_id, company_id, kind, company_size, size_evidence, digital_declaration_on, risk_grade_snapshot, risk_basis_snapshot, valid_from, valid_until, declared_by)
            values ('org_a', ${I.companyA}, 'declared', 'me', 'Evidência fictícia', '2026-01-01', ${grade}, '{}'::jsonb, '2020-01-01', '2099-12-31', 'owner') returning id, valid_from::text, valid_until::text`,
      );
    await admin`update companies set risk_grade = 3 where id = ${I.companyA}`;
    await expect(forged(2)).rejects.toMatchObject({ code: "23514" });
    await admin`update companies set risk_grade = 2 where id = ${I.companyA}`;
    const [row] = (await forged(2)) as unknown as {
      id: string;
      valid_from: string;
      valid_until: string;
    }[];
    expect(row.valid_from).toBe(todayInSaoPaulo());
    expect(row.valid_until).not.toBe("2099-12-31");
    await expect(
      asRuntime(
        "owner",
        (tx) => tx`update company_pcmso_exemption_declarations set company_size = 'epp'`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asRuntime("owner", (tx) => tx`delete from company_pcmso_exemption_declarations`),
    ).rejects.toMatchObject({ code: "42501" });
    // Revogar duas vezes: a segunda é recusada (app e banco).
    await revokePcmsoExemption(owner, I.companyA, {
      reason: "Mudança fictícia de atividade.",
    });
    await expect(
      revokePcmsoExemption(owner, I.companyA, {
        reason: "Mudança fictícia de atividade.",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      asRuntime(
        "owner",
        (tx) =>
          tx`insert into company_pcmso_exemption_declarations (org_id, company_id, kind, reason, valid_from, declared_by)
            values ('org_a', ${I.companyA}, 'revoked', 'Revogação forjada fictícia.', '2026-12-14', 'owner')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("revogação (201) volta a obrigar; histórico só de inclusão; exames e PCMSO intactos", async () => {
    const exam = await createHealthExam("org_a", {
      employeeId: I.employeeA,
      examType: "periodic",
      performedAt: "2026-10-20",
      aptitude: "fit",
      clinicalExamModality: "in_person",
    } as Parameters<typeof createHealthExam>[1]);
    const counts = () =>
      admin`select (select count(*)::int from health_exams) as exams, (select count(*)::int from pcmso_documents) as pcmso, (select count(*)::int from medical_risk_entries) as risks`;
    const before = await counts();
    await declarePcmsoExemption(owner, I.companyA, DECLARATION);
    expect(await counts()).toEqual(before);
    expect(
      (
        await REVOKE(
          req(staff, "POST", { reason: "Motivo fictício longo." }),
          params(I.companyA),
        )
      ).status,
    ).toBe(403);
    const revoked = await REVOKE(
      req(owner, "POST", { reason: "A empresa passou a ter atividade de GR 3." }),
      params(I.companyA),
    );
    expect(revoked.status).toBe(201);
    expect(await revoked.json()).toMatchObject({ kind: "revoked", declaredBy: "owner" });
    const view = await getPcmsoExemption(staff, I.companyA);
    expect(view).toMatchObject({ status: "revoked", exempt: false });
    const history = await (await HISTORY(req(staff), params(I.companyA))).json();
    expect(history.map((e: { kind: string }) => e.kind)).toEqual(["revoked", "declared"]);
    expect(await counts()).toEqual(before);
    expect(await admin`select id from health_exams where id = ${exam.id}`).toHaveLength(
      1,
    );
  });

  it("isolamento: outro tenant 404; serviços desabilitados 403; só PGR lê, sem confirmar exposição", async () => {
    await declarePcmsoExemption(owner, I.companyA, DECLARATION);
    expect((await GET(req(ownerB), params(I.companyA))).status).toBe(404);
    expect(
      (await POST(req(ownerB, "POST", DECLARATION), params(I.companyA))).status,
    ).toBe(404);
    expect(
      (
        await REVOKE(
          req(ownerB, "POST", { reason: "Tentativa fictícia." }),
          params(I.companyA),
        )
      ).status,
    ).toBe(404);
    expect((await HISTORY(req(ownerB), params(I.companyA))).status).toBe(404);
    const [seen] = await runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', 'org_b', true)`;
      return tx`select count(*)::int as n from company_pcmso_exemption_declarations`;
    });
    expect(seen.n).toBe(0);
    await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
    const pgrOnly = await getPcmsoExemption(staff, I.companyA);
    expect(pgrOnly.status).toBe("conditions_changed");
    expect(pgrOnly.conditions.find((c) => c.key === "exposures")).toMatchObject({
      met: false,
      state: "inventário de riscos não apurado",
    });
    await admin`update company_modules set enabled = false where company_id = ${I.companyA}`;
    expect((await GET(req(staff), params(I.companyA))).status).toBe(403);
    const [hidden] = await asRuntime(
      "staff",
      (tx) => tx`select count(*)::int as n from company_pcmso_exemption_declarations`,
    );
    expect(hidden.n).toBe(0);
  });
});
