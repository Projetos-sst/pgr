/**
 * NOB-110 (auditoria M-03/C-14, reprodução R-08): o funcionário das tabelas da Medicina é amarrado
 * à org (FK composta) e, na condição crônica, à empresa (gatilho), contra Postgres efêmero:
 * - R-08 invertida: o coordenador da empresa A não grava, por SQL direto do `app_runtime`,
 *   condição de trabalhador de outra empresa da mesma org; controle: trabalhador da empresa ou
 *   com exame nela é aceito;
 * - funcionário de outra org: recusado pelo gatilho e, sem ele, pela FK composta;
 * - a função de apoio recusa sessão sem tenant, tenant vazio e outra org;
 * - legado: com linhas incoerentes, o diagnóstico da 0107 cria a FK NOT VALID, mantém a simples e
 *   não altera nenhuma linha (transação desfeita no fim).
 * Dados fictícios.
 */
import fs from "node:fs";
import path from "node:path";
import type postgres from "postgres";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";
import { linkByInvitation as link } from "../_helpers/professional-link";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000f1";
const COMPANY_A2 = "aaaaaaaa-0000-4000-8000-0000000000f2";
const EMPLOYEE_A2 = "aaaaaaaa-0000-4000-8000-0000000000f3";

/** O bloco de diagnóstico da 0107 (M-03), como foi aplicado. */
function diagnosticBlock(): string {
  const file = path.resolve(
    process.cwd(),
    "src/shared/db/migrations/0107_medicina_auditoria_integracao.sql",
  );
  const chunks = fs.readFileSync(file, "utf8").split("--> statement-breakpoint");
  const found = chunks.filter((c) => c.includes("bad_chronic") && c.includes("DO $$"));
  expect(found).toHaveLength(1);
  return found[0];
}

(enabled ? describe : describe.skip)(
  "M-03/C-14: funcionário amarrado à org e à empresa",
  () => {
    let admin: ReturnType<typeof postgres>;
    let runtime: ReturnType<typeof postgres>;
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
      await runtime?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin`insert into users (id,email) values ('owner','o@example.test'),('coord','c@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','coord','collaborator')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '91301', 'physician', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
      await link(owner, COORDINATOR, {
        userId: "coord",
        reason: "Coordenadora fictícia.",
      });
      await admin`insert into companies (id, org_id, cnpj, razao_social) values (${COMPANY_A2}, 'org_a', '33444555000166', 'Outra Empresa Fictícia Ltda')`;
      await admin`insert into employees (id, org_id, company_id, full_name, cpf) values (${EMPLOYEE_A2}, 'org_a', ${COMPANY_A2}, 'Func Outra Empresa', '55566677788')`;
    });

    const asRuntime = <T>(
      org: string | null,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
    ) =>
      runtime.begin(async (tx) => {
        if (org !== null) await tx`select set_config('app.current_org', ${org}, true)`;
        await tx`select set_config('app.current_actor', 'coord', true)`;
        return fn(tx);
      }) as Promise<T>;
    const insertAsCoordinator = (employeeId: string) =>
      asRuntime(
        "org_a",
        (tx) =>
          tx`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
          values ('org_a', ${I.companyA}, ${employeeId}, 'Condição fictícia.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord') returning id`,
      );
    const constraints = async () =>
      (await admin`select conname, convalidated from pg_constraint
      where conname in ('fk_employee_chronic_conditions_employee', 'fk_employee_chronic_conditions_employee_org',
        'fk_fatigue_checkins_employee', 'fk_fatigue_checkins_employee_org', 'uq_employees_id_org')
      order by conname`) as unknown as { conname: string; convalidated: boolean }[];

    it("R-08 invertida: coordenador não grava condição de trabalhador de outra empresa; controle aceito", async () => {
      await expect(insertAsCoordinator(EMPLOYEE_A2)).rejects.toMatchObject({
        code: "23514",
        constraint_name: "employee_chronic_conditions_employee_company",
      });
      await expect(insertAsCoordinator(I.employeeA)).resolves.toHaveLength(1);
      // Trabalhador transferido, mas com exame na empresa: aceito (é o caso do ramo do examinador).
      await admin`insert into health_exams (org_id, employee_id, company_id, company_origin, exam_type, performed_at, aptitude)
      values ('org_a', ${EMPLOYEE_A2}, ${I.companyA}, 'registered', 'periodic', '2026-03-10', 'fit')`;
      await expect(insertAsCoordinator(EMPLOYEE_A2)).resolves.toHaveLength(1);
      // Owner (manutenção, sem tenant) também passa pela coerência.
      await expect(
        admin`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
        values ('org_a', ${COMPANY_A2}, ${I.employeeA}, 'Forjada.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord')`,
      ).rejects.toMatchObject({ code: "23514" });
    });

    it("funcionário de outra org: recusado pelo gatilho e, sem ele, pela FK composta", async () => {
      await expect(insertAsCoordinator(I.employeeB)).rejects.toMatchObject({
        code: "23514",
      });
      // Sem o gatilho (desfeito no rollback), a FK composta recusa sozinha.
      await expect(
        admin.begin(async (tx) => {
          await tx`alter table employee_chronic_conditions disable trigger employee_chronic_conditions_employee_guard`;
          await tx`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
          values ('org_a', ${I.companyA}, ${I.employeeB}, 'Forjada.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord')`;
        }),
      ).rejects.toMatchObject({
        code: "23503",
        constraint_name: "fk_employee_chronic_conditions_employee_org",
      });
      // Base limpa: FKs compostas validadas, as simples removidas.
      expect(await constraints()).toEqual([
        { conname: "fk_employee_chronic_conditions_employee_org", convalidated: true },
        { conname: "fk_fatigue_checkins_employee_org", convalidated: true },
        { conname: "uq_employees_id_org", convalidated: true },
      ]);
    });

    it("função de apoio: sem tenant, tenant vazio ou outra org → 42501; cliente sem acesso não grava", async () => {
      for (const org of [null, "", "org_b"])
        await expect(
          asRuntime(
            org,
            (tx) =>
              tx`select public.chronic_condition_employee_in_company('org_a', ${I.companyA}::uuid, ${I.employeeA}::uuid)`,
          ),
        ).rejects.toMatchObject({ code: "42501" });
      const [row] = (await asRuntime(
        "org_a",
        (tx) =>
          tx`select public.chronic_condition_employee_in_company('org_a', ${I.companyA}::uuid, ${EMPLOYEE_A2}::uuid) as ok`,
      )) as unknown as { ok: boolean }[];
      expect(row.ok).toBe(false);
      // Outro tenant gravando para a org A: o gatilho não consulta nada, a RLS recusa.
      await expect(
        asRuntime(
          "org_b",
          (tx) =>
            tx`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
            values ('org_a', ${I.companyA}, ${I.employeeA}, 'Forjada.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("legado: com linhas incoerentes, o diagnóstico cria a FK NOT VALID, mantém a simples e não altera linhas", async () => {
      const legacy = "aaaaaaaa-0000-4000-8000-0000000000f5";
      const outcome = await admin
        .begin(async (tx) => {
          // Estado da 0106: só as FKs simples.
          await tx`alter table employee_chronic_conditions drop constraint fk_employee_chronic_conditions_employee_org`;
          await tx`alter table fatigue_checkins drop constraint fk_fatigue_checkins_employee_org`;
          await tx`alter table employee_chronic_conditions add constraint fk_employee_chronic_conditions_employee foreign key (employee_id) references employees(id) on delete restrict`;
          await tx`alter table fatigue_checkins add constraint fk_fatigue_checkins_employee foreign key (employee_id) references employees(id) on delete restrict`;
          // Linhas legadas sintéticas (sem gatilhos nem FKs): funcionário de outra org e de outra empresa.
          await tx`set local session_replication_role = replica`;
          await tx`insert into employee_chronic_conditions (id, org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
          values (${legacy}, 'org_a', ${I.companyA}, ${I.employeeB}, 'Legado fictício.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord'),
                 (gen_random_uuid(), 'org_a', ${I.companyA}, ${EMPLOYEE_A2}, 'Legado fictício 2.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord')`;
          await tx`set local session_replication_role = origin`;
          const before =
            await tx`select * from employee_chronic_conditions where id = ${legacy}`;
          await tx.unsafe(diagnosticBlock());
          const after =
            await tx`select * from employee_chronic_conditions where id = ${legacy}`;
          const state = await tx`select conname, convalidated from pg_constraint
          where conname in ('fk_employee_chronic_conditions_employee', 'fk_employee_chronic_conditions_employee_org',
            'fk_fatigue_checkins_employee', 'fk_fatigue_checkins_employee_org') order by conname`;
          // A consulta de diagnóstico documentada na migration aponta as linhas.
          const [diag] = await tx`select
          (select count(*) from employee_chronic_conditions c join employees e on e.id = c.employee_id where e.org_id <> c.org_id)::int as org,
          (select count(*) from employee_chronic_conditions c join employees e on e.id = c.employee_id and e.org_id = c.org_id
            where e.company_id <> c.company_id and not exists (select 1 from health_exams h
              where h.org_id = c.org_id and h.company_id = c.company_id and h.employee_id = c.employee_id))::int as company`;
          // A FK NOT VALID vale para linha nova (sem o gatilho, a FK recusa sozinha).
          await tx`alter table employee_chronic_conditions disable trigger employee_chronic_conditions_employee_guard`;
          const newRow = await tx
            .savepoint(
              (sp) =>
                sp`insert into employee_chronic_conditions (org_id, company_id, employee_id, description, status, created_by_medico_id, created_by, updated_by_medico_id, updated_by)
                values ('org_a', ${I.companyA}, ${I.employeeB}, 'Nova.', 'active', ${COORDINATOR}, 'coord', ${COORDINATOR}, 'coord')`,
            )
            .then(
              () => "aceita",
              (e: { constraint_name?: string }) => e.constraint_name,
            );
          throw Object.assign(new Error("rollback"), {
            payload: { before, after, state: [...state], diag, newRow },
          });
        })
        .catch((e: { payload?: unknown }) => e.payload);
      const { before, after, state, diag, newRow } = outcome as {
        before: unknown[];
        after: unknown[];
        state: unknown[];
        diag: { org: number; company: number };
        newRow: string;
      };
      expect(newRow).toBe("fk_employee_chronic_conditions_employee_org");
      expect(after).toEqual(before);
      expect(state).toEqual([
        { conname: "fk_employee_chronic_conditions_employee", convalidated: true },
        { conname: "fk_employee_chronic_conditions_employee_org", convalidated: false },
        { conname: "fk_fatigue_checkins_employee_org", convalidated: true },
      ]);
      expect(diag).toEqual({ org: 1, company: 1 });
      // Tudo desfeito: a base volta ao estado limpo.
      expect(await constraints()).toEqual([
        { conname: "fk_employee_chronic_conditions_employee_org", convalidated: true },
        { conname: "fk_fatigue_checkins_employee_org", convalidated: true },
        { conname: "uq_employees_id_org", convalidated: true },
      ]);
      expect(
        await admin`select 1 from employee_chronic_conditions where id = ${legacy}`,
      ).toHaveLength(0);
    });
  },
);
