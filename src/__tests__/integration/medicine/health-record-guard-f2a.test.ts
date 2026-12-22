/**
 * NOB-110 (F2a, guarda do prontuário, NR-7 7.6.1 e 7.6.1.1): nenhum registro de saúde é apagado por
 * cascata, nem pela exclusão da empresa, do funcionário ou do escritório. Reproduções do desenho
 * `04-DESENHO-F2-LACUNAS-NORMATIVAS-P1.md` (R-F2-01 e o caminho do webhook), com a expectativa
 * correta: no código de `8d6d0c42` estes testes falham, porque a exclusão passava e levava junto o
 * exame, os complementares, o ASO assinado e as entregas. Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/auth/require-office-staff", () => ({
  requireOfficeStaff: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { deleteCompanyAction } from "@/shared/server/actions/pgr/companies";
import { deleteEmployeeAction } from "@/shared/server/actions/pgr/employees";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;
const asRole = (role: "owner" | "collaborator", tenantId = "org_a") =>
  mockedGate.mockResolvedValue({ userId: "owner", tenantId, plan: "free", role });

const EXAM = "aaaaaaaa-0000-4000-8000-0000000f2a01";
const PROC = "aaaaaaaa-0000-4000-8000-0000000f2a02";
const SIGNED = "aaaaaaaa-0000-4000-8000-0000000f2a03";
const DELIVERY = "aaaaaaaa-0000-4000-8000-0000000f2a04";
const EXAM_ONLY_RESULT = "aaaaaaaa-0000-4000-8000-0000000f2a05";
const PROC_ONLY_RESULT = "aaaaaaaa-0000-4000-8000-0000000f2a06";
const HASH = "a".repeat(64);

type Sql = ReturnType<typeof postgres>;

/**
 * Exame de `employeeA` (empresa A) com complementar disponível, ASO assinado (fluxo B) e entrega,
 * sem nota clínica, crônica nem fadiga: só as FKs da cadeia do ASO o protegeriam. O seed roda como
 * dono com os gatilhos desligados na sessão (`session_replication_role = replica`), só para montar
 * o estado; a exclusão testada roda com os gatilhos e as FKs normais.
 */
async function seedSignedAsoChain(admin: Sql): Promise<void> {
  await admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.health_exams (id, org_id, employee_id, company_id, company_origin,
      exam_type, performed_at, valid_until, aptitude, clinical_exam_modality)
      values (${EXAM}, 'org_a', ${I.employeeA}, ${I.companyA}, 'registered', 'periodic',
        '2026-10-20', '2027-10-20', 'fit', 'in_person')`;
    await tx`insert into public.health_exam_procedures (id, org_id, company_id, health_exam_id,
      procedure_code, performed_at, result_status, result_interpretation, created_by)
      values (${PROC}, 'org_a', ${I.companyA}, ${EXAM}, '0281', '2026-10-19', 'available', 'normal', 'owner')`;
    await tx`insert into public.aso_signed_documents (id, org_id, company_id, health_exam_id, origin,
      signature_method, verification_reference, signer_name, signer_registration, signer_uf,
      conclusion, signed_on, storage_path, file_sha256, size_bytes, registered_by)
      values (${SIGNED}, 'org_a', ${I.companyA}, ${EXAM}, 'external_clinic', 'handwritten',
        'Original físico fictício arquivado', 'Dr. Examinador Fictício', '70002', 'MA', 'fit',
        '2026-10-21', 'org_a/f2a/aso.pdf', ${HASH}, 10, 'owner')`;
    await tx`insert into public.aso_deliveries (id, org_id, company_id, health_exam_id, employee_id,
      signed_document_id, document_sha256, kind, occurred_at, recorded_by)
      values (${DELIVERY}, 'org_a', ${I.companyA}, ${EXAM}, ${I.employeeA}, ${SIGNED}, ${HASH},
        'physical_copy_requested', now(), 'owner')`;
  });
}

/** Exame sem ASO, só com um complementar com resultado registrado (prontuário, NR-7 7.6.1). */
async function seedExamWithResultOnly(admin: Sql): Promise<void> {
  await admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.health_exams (id, org_id, employee_id, company_id, company_origin,
      exam_type, performed_at, aptitude, clinical_exam_modality)
      values (${EXAM_ONLY_RESULT}, 'org_a', ${I.employeeA}, ${I.companyA}, 'registered', 'admissional',
        '2026-09-01', 'fit', 'in_person')`;
    await tx`insert into public.health_exam_procedures (id, org_id, company_id, health_exam_id,
      procedure_code, performed_at, result_status, result_interpretation, created_by)
      values (${PROC_ONLY_RESULT}, 'org_a', ${I.companyA}, ${EXAM_ONLY_RESULT}, '0295', '2026-08-30',
        'available', 'altered', 'owner')`;
  });
}

async function healthCounts(admin: Sql, orgId = "org_a") {
  const [row] = await admin`select
      (select count(*)::int from public.health_exams where org_id = ${orgId}) as exams,
      (select count(*)::int from public.health_exam_procedures where org_id = ${orgId}) as procedures,
      (select count(*)::int from public.aso_signed_documents where org_id = ${orgId}) as signed,
      (select count(*)::int from public.aso_deliveries where org_id = ${orgId}) as deliveries,
      (select count(*)::int from public.employees where org_id = ${orgId}) as employees,
      (select count(*)::int from public.companies where org_id = ${orgId}) as companies`;
  return row as Record<string, number>;
}

const errorOf = (p: Promise<unknown>) =>
  p.then(
    () => "OK",
    (e: { code?: string; constraint_name?: string }) => ({
      code: e.code,
      constraint_name: e.constraint_name,
    }),
  );

(enabled ? describe : describe.skip)(
  "F2a: guarda do prontuário (exclusões em cascata)",
  () => {
    let admin: Sql;
    let runtime: Sql;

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
      await runtime?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      mockedGate.mockReset();
      asRole("owner");
    });

    const asRuntime = <T>(
      orgId: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) =>
      runtime.begin(async (tx) => {
        await tx`select set_config('app.current_org', ${orgId}, true), set_config('app.current_actor', 'owner', true)`;
        return fn(tx);
      });

    it("A-01: excluir a empresa com exame e ASO assinado é recusado (IN_USE) e nada é apagado", async () => {
      await seedSignedAsoChain(admin);
      const before = await healthCounts(admin);

      const result = await deleteCompanyAction(I.companyA);

      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("IN_USE");
      expect(await healthCounts(admin)).toEqual(before);
    });

    it("A-01 (funcionário): excluir o funcionário com exame é recusado (IN_USE) e nada é apagado", async () => {
      await seedExamWithResultOnly(admin);
      const before = await healthCounts(admin);

      const result = await deleteEmployeeAction(I.employeeA);

      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("IN_USE");
      expect(await healthCounts(admin)).toEqual(before);
    });

    it("A-01 (SQL direto do app_runtime): DELETE da empresa ou do funcionário não leva o exame", async () => {
      await seedSignedAsoChain(admin);
      const before = await healthCounts(admin);

      expect(
        await errorOf(
          asRuntime(
            "org_a",
            (tx) => tx`delete from public.companies where id = ${I.companyA}`,
          ),
        ),
      ).toMatchObject({ code: "23503" });
      expect(
        await errorOf(
          asRuntime(
            "org_a",
            (tx) => tx`delete from public.employees where id = ${I.employeeA}`,
          ),
        ),
      ).toMatchObject({ code: "23503" });
      expect(await healthCounts(admin)).toEqual(before);
    });

    it("A-02: apagar o escritório (como faz o webhook do Clerk) com registro de saúde é recusado", async () => {
      await seedSignedAsoChain(admin);
      const before = await healthCounts(admin);

      expect(
        await errorOf(admin`delete from public.orgs where id = 'org_a'`),
      ).toMatchObject({ code: "23503", constraint_name: "orgs_health_records_retained" });
      expect(await healthCounts(admin)).toEqual(before);
    });

    it("exame com complementar com resultado: o app_runtime não apaga o exame por SQL direto", async () => {
      await seedExamWithResultOnly(admin);

      expect(
        await errorOf(
          asRuntime(
            "org_a",
            (tx) => tx`delete from public.health_exams where id = ${EXAM_ONLY_RESULT}`,
          ),
        ),
      ).toMatchObject({ code: "42501" });
      const [row] =
        await admin`select count(*)::int as n from public.health_exam_procedures where id = ${PROC_ONLY_RESULT}`;
      expect(row.n).toBe(1);
    });

    it("exame com ASO assinado: nem o dono da tabela apaga o exame (FK do ASO)", async () => {
      await seedSignedAsoChain(admin);

      expect(
        await errorOf(admin`delete from public.health_exams where id = ${EXAM}`),
      ).toMatchObject({ code: "23503" });
    });

    it("controle: empresa sem inventário e funcionário sem registro de saúde continuam excluíveis", async () => {
      const result = await deleteEmployeeAction(I.employeeA);
      expect(result.ok).toBe(true);
      await admin`delete from public.ges where company_id = ${I.companyA}`;
      const company = await deleteCompanyAction(I.companyA);
      expect(company.ok).toBe(true);
    });

    it("controle: escritório sem registro de saúde continua excluível pelo dono", async () => {
      expect(await errorOf(admin`delete from public.orgs where id = 'org_b'`)).toBe("OK");
    });
  },
);
