/**
 * Relatório analítico definitivo (NOB-110, F4; NR-7 7.6.2) contra Postgres efêmero. Começa pela
 * REPRODUÇÃO dos defeitos do conteúdo v4 (desenho F4, §0):
 * 1. complementar de exame anulado ainda contava nas alíneas b e c;
 * 2. complementares avulsos (#200) ficavam de fora da alínea b;
 * 3. o código 0295 (exame clínico) registrado como complementar entrava na alínea b;
 * 4. coordenador com escopo de acesso restrito gerava o relatório sem aviso (recortes parciais).
 * Dados 100% fictícios.
 */
import type postgres from "postgres";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));
jest.mock("@/shared/dates", () => ({
  ...jest.requireActual("@/shared/dates"),
  todayInSaoPaulo: () => "2026-11-02",
}));
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { annulHealthExam } from "@/shared/db/repositories/health-exams";
import { linkByInvitation as link } from "../_helpers/professional-link";
import {
  generateReport,
  getReport,
} from "@/shared/server/medicine/analytical-report-core";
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
const doctor: TenantContext = { ...owner, userId: "doctor", role: "collaborator" };
const MEDICO = "aaaaaaaa-0000-4000-8000-000000000f41";
const EMPLOYEE_2 = "cccccccc-0000-4000-8000-000000000f42";
const WORK_UNIT_2 = "cccccccc-0000-4000-8000-000000000f43";
const GES_2 = "cccccccc-0000-4000-8000-000000000f44";
const FIRST = { periodStart: "2025-11-01", periodEnd: "2026-10-31" };
const REASON = "Anulação fictícia para o teste do relatório.";

type ArchivedB = {
  items: {
    b: {
      total: number;
      byProcedure: { procedureCode: string; count: number }[];
    };
  };
};

(enabled ? describe : describe.skip)("analytical report v5 (NOB-110, F4)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
    runtime = (await import("postgres")).default(
      process.env.INTEGRATION_APP_RUNTIME_URL!,
      { max: 1, prepare: false },
    );
  });
  afterAll(async () => {
    process.env = originalEnv;
    await runtime?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await seedPgrBase(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('doctor','d@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','doctor','collaborator')`;
    await admin`update companies set risk_grade=3 where id=${I.companyA}`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, rqe, affiliation, status)
      values (${MEDICO}, 'org_a', 'Dra. Coordenadora Fictícia', '64001', 'physician', 'MA', '964', 'internal', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${MEDICO}, '2025-01-01', 'owner')`;
    await admin`insert into employees (id, org_id, company_id, full_name, cpf, admission_date) values (${EMPLOYEE_2}, 'org_a', ${I.companyA}, 'Func Dois', '11122233344', '2024-01-10')`;
    await admin`update employees set admission_date='2024-01-10' where id=${I.employeeA}`;
    await link(owner, MEDICO, { userId: "doctor", reason: "Coordenadora fictícia." });
    (requireOfficeStaff as jest.Mock).mockResolvedValue(staff);
  });

  const exam = async (employee: string, date: string) => {
    const [row] =
      await admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
        values ('org_a', ${employee}, ${I.companyA}, 'registered', 'periodic', ${date}, 'fit') returning id`;
    return row.id as string;
  };
  const procedure = (examId: string, code: string, date: string) =>
    admin`insert into health_exam_procedures (org_id, company_id, health_exam_id, procedure_code, performed_at, result_status, result_interpretation, created_by)
      values ('org_a', ${I.companyA}, ${examId}, ${code}, ${date}, 'available', 'normal', 'staff')`;
  const archivedB = async () => {
    const created = await generateReport(doctor, I.companyA, FIRST);
    return ((await getReport(staff, created.id)).content as ArchivedB).items.b;
  };

  describe("reprodução dos defeitos do conteúdo v4", () => {
    it("defeito 1: complementar de exame anulado não conta na alínea b", async () => {
      const active = await exam(I.employeeA, "2026-03-10");
      await procedure(active, "0281", "2026-03-08");
      const annulled = await exam(EMPLOYEE_2, "2026-04-10");
      await procedure(annulled, "0281", "2026-04-08");
      await procedure(annulled, "0693", "2026-04-08");
      await annulHealthExam(staff, annulled, REASON);
      const b = await archivedB();
      expect(b.byProcedure.map((p) => [p.procedureCode, p.count])).toEqual([["0281", 1]]);
      expect(b.total).toBe(1);
    });

    it("defeito 2: complementar avulso (#200) conta na alínea b", async () => {
      await admin`insert into standalone_complementary_procedures (org_id, company_id, employee_id, procedure_code, performed_at, created_by, updated_by)
        values ('org_a', ${I.companyA}, ${I.employeeA}, '0281', '2026-05-02', 'staff', 'staff')`;
      const b = await archivedB();
      expect(b.byProcedure.map((p) => [p.procedureCode, p.count])).toEqual([["0281", 1]]);
      expect(b.total).toBe(1);
    });

    it("defeito 3: o código 0295 (exame clínico) não conta como complementar", async () => {
      const id = await exam(I.employeeA, "2026-03-10");
      await procedure(id, "0295", "2026-03-10");
      await procedure(id, "0281", "2026-03-08");
      const b = await archivedB();
      expect(b.byProcedure.map((p) => p.procedureCode)).not.toContain("0295");
      expect(b.total).toBe(1);
    });

    it("defeito 4: coordenador com escopo restrito a uma unidade não gera relatório parcial sem aviso", async () => {
      // Segunda unidade da empresa, com GES, trabalhador e exame: fora do escopo da coordenadora.
      await admin`insert into work_units (id, org_id, company_id, name, description) values (${WORK_UNIT_2}, 'org_a', ${I.companyA}, 'WU A-2', 'desc')`;
      await admin`insert into ges (id, org_id, company_id, work_unit_id, name) values (${GES_2}, 'org_a', ${I.companyA}, ${WORK_UNIT_2}, 'GES A-2')`;
      await admin`update employees set ges_id=${GES_2} where id=${EMPLOYEE_2}`;
      await exam(EMPLOYEE_2, "2026-04-10");
      await admin`insert into member_access_scopes (org_id, user_id, company_id, work_unit_id, area, granted_by)
        values ('org_a', 'doctor', ${I.companyA}, ${I.workUnitA}, 'health', 'owner')`;
      // A RLS esconde da coordenadora o GES da outra unidade: um recorte por GES sairia parcial.
      const visibleGes = await runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', 'org_a', true), set_config('app.current_actor', 'doctor', true)`;
        return tx`select id from ges where company_id = ${I.companyA}`;
      });
      expect(visibleGes.map((g) => g.id)).toEqual([I.gesA]);
      await expect(generateReport(doctor, I.companyA, FIRST)).rejects.toMatchObject({
        code: "VALIDATION",
        message: expect.stringMatching(/acesso está restrito/),
      });
    });
  });
  describe("regras de contagem v5", () => {
    it("aceite de aproveitamento (NR-7 7.5.17) não conta como nova realização na alínea b", async () => {
      const periodic = await exam(I.employeeA, "2026-01-10");
      await procedure(periodic, "0281", "2026-01-08");
      const [source] =
        await admin`select id from health_exam_procedures where health_exam_id = ${periodic}`;
      const [admissional] =
        await admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
          values ('org_a', ${EMPLOYEE_2}, ${I.companyA}, 'registered', 'admissional', '2026-02-20', 'fit') returning id`;
      await admin`insert into aso_procedure_reuses (org_id, company_id, health_exam_id, action, source_procedure_id, procedure_code, justification, author_medico_id, recorded_by)
        values ('org_a', ${I.companyA}, ${admissional.id}, 'accepted', ${source.id}, '0281', 'Aproveitamento fictício (NR-7 7.5.17).', ${MEDICO}, 'doctor')`;
      const b = await archivedB();
      // Um só 0281: o aproveitado conta uma vez, na data e no exame de origem.
      expect(b.byProcedure.map((p) => [p.procedureCode, p.count])).toEqual([["0281", 1]]);
      expect(b.total).toBe(1);
    });
  });
});
