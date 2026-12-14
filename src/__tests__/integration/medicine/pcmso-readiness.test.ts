/**
 * Conferência do PCMSO (NOB-148) contra Postgres efêmero: dados reais de empresa, coordenador,
 * inventário validado e médicos; isolamento por tenant, módulo Medicina e perfil cliente.
 * A validação técnica do risco e a designação do coordenador entram por fixture (admin): os
 * fluxos de origem já são cobertos em `risk-authorizations` e `pcmso-coordinators`. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  requireOfficeStaff: jest.fn(),
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
}));
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { registerMedicalRiskSourceAction } from "@/shared/server/actions/medicine/risk-sources";
import { getPcmsoReadinessAction } from "@/shared/server/actions/medicine/pcmso-readiness";
import { GET } from "@/app/api/v1/companies/[id]/pcmso-readiness/route";
import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const MEDICO = "b1111111-1111-4111-8111-111111111111";

const gate = (tenantId = "org_a") =>
  (requireOfficeStaff as jest.Mock).mockResolvedValue({
    userId: "registrador",
    tenantId,
    role: "owner",
    plan: "free",
  });

(enabled ? describe : describe.skip)("pcmso readiness (NOB-148)", () => {
  let admin: ReturnType<typeof postgres>;
  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
  });
  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    gate();
  });

  async function completeData() {
    await admin`update companies set cnae='4120-4', main_activity='Construção de edifícios', risk_grade=3 where id=${I.companyA}`;
    await admin`update risks set noxious_agent_code='02.01.001', possible_injuries='Perda auditiva' where id=${I.riskA}`;
    await admin`insert into medicos (id, org_id, name, crm, registration_uf, rqe, profession, affiliation, status)
      values (${MEDICO}, 'org_a', 'Dra. Fictícia', '12345', 'SP', '6789', 'physician', 'internal', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${MEDICO}, '2026-01-01', 'registrador')`;
    const created = await registerMedicalRiskSourceAction(I.companyA, {
      kind: "internal",
      pgrId: I.pgrA,
    });
    if (!created.ok) throw new Error(`fixture: ${created.error.code}`);
    await admin`update medical_risk_entries set status='validated', reviewed_by='prof-ficticio', reviewed_at=now() where source_id=${created.data.id}`;
    return created.data.id;
  }

  /**
   * Plano aprovado por fixture (o fluxo de aprovação é coberto em `exam-plans.test.ts`), com o
   * conjunto de riscos validados da fonte (`riskIds`, lote 3) como o app grava.
   */
  const approvedPlan = (sourceId: string, version = 1) =>
    admin`insert into medical_exam_plans (org_id, company_id, version, status, based_on, rules_version, catalog_version, prepared_by, approved_by_user, approved_by_medico_id, approved_at)
      values ('org_a', ${I.companyA}, ${version}, 'approved',
        jsonb_build_object('sources', jsonb_build_array(jsonb_build_object('id', ${sourceId}::text)),
          'riskIds', (select coalesce(jsonb_agg(e.id::text order by e.id), '[]'::jsonb) from medical_risk_entries e
            where e.source_id::text = ${sourceId}::text and e.status = 'validated')),
        'regras', 'catalogo', 'registrador', 'medica', ${MEDICO}, now())`;

  const codes = (items: { code: string; severity: string }[], severity: string) =>
    items.filter((i) => i.severity === severity).map((i) => i.code);

  it("sem plano de exames aprovado, bloqueia; com plano aprovado sobre a fonte atual, só restam as etapas inexistentes", async () => {
    const sourceId = await completeData();
    const noPlan = await getPcmsoReadinessAction(I.companyA);
    if (!noPlan.ok) throw new Error(noPlan.error.code);
    expect(codes(noPlan.data.items, "blocking")).toEqual(["exam_plan"]);
    await approvedPlan(sourceId);
    const result = await getPcmsoReadinessAction(I.companyA);
    if (!result.ok) throw new Error(result.error.code);
    expect(codes(result.data.items, "blocking")).toEqual([]);
    // O plano desta fixture não tem exames: nada a cobrir com critérios (NOB-153), e o item deixou
    // de ser etapa inexistente. O aviso com exames sem critério é testado em interpretation-criteria.
    // Sem relatório analítico elaborado (NOB-154): aviso, não etapa inexistente. Texto-base ainda
    // no padrão do modelo (NOB-109): aviso que não impede a prévia.
    // Sem campanha de saúde planejada no ciclo (NOB-108): aviso, nunca bloqueio.
    // Sem ciclo do cronograma anual cadastrado (NOB-110, F5b): aviso, nunca bloqueio.
    expect(codes(result.data.items, "warning")).toEqual([
      "health_campaigns",
      "analytical_report",
      "pcmso_text_defaults",
      "annual_schedule_missing",
    ]);
    // Clínicas (questionário P2) e campanhas de saúde (NOB-108) deixaram de ser etapa inexistente.
    expect(codes(result.data.items, "not_available")).toEqual([]);
    expect(result.data.ready).toBe(true);
  });

  it("inventário por GES (v7): GES sem risco validado é pendência; só a declaração formal é inexistência", async () => {
    const sourceId = await completeData();
    await approvedPlan(sourceId);
    const [group] =
      await admin`insert into ges (org_id, company_id, work_unit_id, name) values ('org_a', ${I.companyA}, ${I.workUnitA}, 'GES Fictício Sem Risco') returning id`;
    const before = await getPcmsoReadinessAction(I.companyA);
    if (!before.ok) throw new Error(before.error.code);
    // Aviso novo, sem bloqueio novo: os bloqueios atuais não mudam.
    expect(codes(before.data.items, "blocking")).toEqual([]);
    const item = before.data.items.find((i) => i.code === "ges_risk_inventory");
    expect(item?.severity).toBe("warning");
    expect(item?.message).toContain(
      "Inventário de riscos ainda não validado em 1 GES (sem risco validado e sem declaração de inexistência de riscos): GES Fictício Sem Risco.",
    );
    expect(item?.message).not.toContain("GES A");
    // Declaração de inexistência do profissional autorizado (fluxo coberto em risk-absence) na
    // fonte vigente: o GES deixa de ser pendência.
    await admin`insert into medical_risk_absence_declarations (org_id, company_id, source_id, ges_id, exposure_group, job_role, justification, declared_by)
      values ('org_a', ${I.companyA}, ${sourceId}, ${group.id}, 'GES Fictício Sem Risco', '', 'Justificativa fictícia com mais de vinte caracteres.', 'prof-ficticio')`;
    const after = await getPcmsoReadinessAction(I.companyA);
    if (!after.ok) throw new Error(after.error.code);
    expect(codes(after.data.items, "warning")).not.toContain("ges_risk_inventory");
    expect(codes(after.data.items, "blocking")).toEqual([]);
  });

  it("plano aprovado legado (sem tipos nem clínica): avisos, sem bloquear e sem preencher o item", async () => {
    const sourceId = await completeData();
    await approvedPlan(sourceId);
    const [plan] =
      await admin`select id from medical_exam_plans where company_id=${I.companyA} and status='approved'`;
    const [item] = await admin`insert into medical_exam_plan_items
        (org_id, company_id, plan_id, exposure_group, procedure_code, origin, rule_id, periodicity,
         created_by, updated_by)
      values ('org_a', ${I.companyA}, ${plan.id}, 'GES A', '0281', 'suggested', 'r1', 'Anual',
        'registrador', 'registrador') returning id`;
    const result = await getPcmsoReadinessAction(I.companyA);
    if (!result.ok) throw new Error(result.error.code);
    expect(codes(result.data.items, "blocking")).toEqual([]);
    expect(codes(result.data.items, "warning")).toEqual(
      expect.arrayContaining(["exam_plan_types_missing", "exam_plan_clinics_missing"]),
    );
    // A conferência não grava nada no item legado.
    const [row] =
      await admin`select exam_types, periodicity_months, clinic_id from medical_exam_plan_items where id=${item.id}`;
    expect(row).toEqual({ exam_types: null, periodicity_months: null, clinic_id: null });
  });

  it("sem dados da empresa, coordenador, fonte e médico, bloqueia cada um", async () => {
    const result = await getPcmsoReadinessAction(I.companyA);
    if (!result.ok) throw new Error(result.error.code);
    expect(codes(result.data.items, "blocking")).toEqual([
      "company_cnae",
      "company_activity",
      "company_risk_grade",
      "coordinator",
      "risk_source",
      "examiners",
      "exam_plan",
    ]);
  });

  it("plano aprovado sobre fonte anterior bloqueia (MED-14, SEG-21)", async () => {
    await completeData();
    await approvedPlan("00000000-0000-4000-8000-000000000000");
    const result = await getPcmsoReadinessAction(I.companyA);
    if (!result.ok) throw new Error(result.error.code);
    expect(codes(result.data.items, "blocking")).toEqual(["exam_plan_outdated"]);
  });

  it("coordenador encerrado não conta; risco pendente avisa e não conta como validado", async () => {
    await completeData();
    await admin`update pcmso_coordinator_assignments set ends_on='2026-06-30', end_reason='Encerramento fictício', ended_by='registrador'`;
    await admin`update medical_risk_entries set status='pending', reviewed_by=null, reviewed_at=null`;
    const result = await getPcmsoReadinessAction(I.companyA);
    if (!result.ok) throw new Error(result.error.code);
    expect(codes(result.data.items, "blocking")).toEqual([
      "coordinator",
      "validated_risks",
      "exam_plan",
    ]);
    expect(codes(result.data.items, "warning")).toEqual([
      "pending_risks",
      "health_campaigns",
      "analytical_report",
      "pcmso_text_defaults",
      "annual_schedule_missing",
    ]);
  });

  it("isolamento, módulo e entrada inválida", async () => {
    await completeData();
    gate("org_b");
    const other = await getPcmsoReadinessAction(I.companyA);
    expect(!other.ok && other.error.code).toBe("NOT_FOUND");
    gate();
    await admin`update company_modules set enabled=false where company_id=${I.companyA} and module='medicine'`;
    const denied = await getPcmsoReadinessAction(I.companyA);
    expect(!denied.ok && denied.error.code).toBe("FORBIDDEN");
    const invalid = await getPcmsoReadinessAction("nao-e-uuid");
    expect(!invalid.ok && invalid.error.code).toBe("VALIDATION");
  });

  it("REST respeita papel e tenant", async () => {
    await completeData();
    const oldApp = process.env.APP_ENV,
      oldBypass = process.env.DEV_API_AUTH_BYPASS;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    const req = (role: string, tenant = "org_a") =>
      new NextRequest(`http://localhost/api/v1/companies/${I.companyA}/pcmso-readiness`, {
        headers: {
          "x-dev-tenant": tenant,
          "x-dev-role": role,
          "x-dev-user": "registrador",
        },
      });
    const context = { params: Promise.resolve({ id: I.companyA }) };
    try {
      const ok = await GET(req("owner"), context);
      expect(ok.status).toBe(200);
      expect((await ok.json()).ready).toBe(false);
      expect((await GET(req("collaborator"), context)).status).toBe(200);
      expect((await GET(req("client"), context)).status).toBe(403);
      expect((await GET(req("owner", "org_b"), context)).status).toBe(404);
    } finally {
      if (oldApp === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = oldApp;
      if (oldBypass === undefined) delete process.env.DEV_API_AUTH_BYPASS;
      else process.env.DEV_API_AUTH_BYPASS = oldBypass;
    }
  });
});
