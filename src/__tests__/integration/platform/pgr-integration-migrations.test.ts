import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { PGR_IDS, seedPgrBase } from "../_helpers/pgr-seed";
import { seedMedicine } from "../_helpers/medicine-seed";
import { ACCESS_IDS, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";

const enabled = !!process.env.INTEGRATION_DATABASE_URL_ADMIN;
const folder = path.resolve("src/shared/db/migrations");
const journal = JSON.parse(
  fs.readFileSync(path.join(folder, "meta/_journal.json"), "utf8"),
) as {
  entries: { idx: number; tag: string; when: number }[];
};
const newTables = [
  "machine_installations",
  "machine_installation_events",
  "pgr_basic_offer_versions",
  "pgr_basic_offer_publication",
  "pgr_basic_offer_events",
  "pgr_review_samples",
  "pgr_review_decisions",
  "health_exam_clinical_notes",
  "health_exam_work_restrictions",
  "clinical_record_access_events",
  "medical_risk_absence_declarations",
  "medico_link_invitations",
  "medico_link_invitation_events",
  "employee_absences",
  "employee_absence_events",
  "employee_absence_clinical_notes",
  "absence_clinical_access_events",
  "employee_chronic_conditions",
  "employee_chronic_condition_events",
  "medical_exam_plan_critical_activities",
  "health_exam_specific_aptitudes",
  "health_exam_specific_aptitude_events",
  "fatigue_programs",
  "fatigue_questionnaire_versions",
  "fatigue_questions",
  "fatigue_checkins",
  "fatigue_checkin_answers",
];
/**
 * Tabelas novas com DELETE por desenho, restrito pela RLS (NOB-110): retirar atividade crítica do
 * RASCUNHO do plano (coordenadora) e retirar aptidão específica do exame (só o examinador).
 * NOB-142: rascunho do questionário de fadiga e suas perguntas (só o coordenador; publicada não).
 */
const deletableTables = new Set([
  "medical_exam_plan_critical_activities",
  "health_exam_specific_aptitudes",
  "fatigue_questionnaire_versions",
  "fatigue_questions",
]);
/** Histórico só de inclusão gravado por gatilho (NOB-110): o app_runtime só lê. */
const readOnlyTables = new Set(["health_exam_specific_aptitude_events"]);

(enabled ? describe : describe.skip)(
  "PGR integration official Drizzle migration chain",
  () => {
    async function isolated(run: (db: ReturnType<typeof postgres>) => Promise<void>) {
      const url = new URL(process.env.INTEGRATION_DATABASE_URL_ADMIN!);
      // This test must never create or seed a database on an application server.
      // `/sst_test` ou um banco de teste por agente (`/sst_test_<nome>`), sempre local.
      if (
        !["localhost", "127.0.0.1"].includes(url.hostname) ||
        !/^\/sst_test(_[a-z0-9_]+)?$/.test(url.pathname)
      )
        throw new Error(
          "Migration rehearsal requires an isolated local /sst_test cluster.",
        );
      const name = `pgr_migration_${randomUUID().replaceAll("-", "")}`;
      const control = postgres(url.toString(), {
        max: 1,
        prepare: false,
        onnotice: () => {},
      });
      let db: ReturnType<typeof postgres> | undefined;
      let created = false;
      try {
        await control.unsafe(`create database "${name}"`);
        created = true;
        url.pathname = `/${name}`;
        db = postgres(url.toString(), { max: 1, prepare: false, onnotice: () => {} });
        await db.unsafe(fs.readFileSync("scripts/ci-integration-bootstrap.sql", "utf8"));
        await run(db);
      } finally {
        await db?.end({ timeout: 5 });
        try {
          if (created) await control.unsafe(`drop database "${name}"`);
        } finally {
          await control.end({ timeout: 5 });
        }
      }
    }

    async function assertFinal(db: ReturnType<typeof postgres>) {
      const rows =
        await db`select hash, created_at from drizzle.__drizzle_migrations order by id`;
      expect(rows).toHaveLength(journal.entries.length);
      expect(Number(rows.at(-1)!.created_at)).toBe(journal.entries.at(-1)!.when);
      const tables = await db<{ relname: string; relrowsecurity: boolean }[]>`
      select relname, relrowsecurity from pg_class
      where relnamespace='public'::regnamespace and relname in ${db(newTables)}`;
      expect(tables.map((t) => t.relname).sort()).toEqual([...newTables].sort());
      expect(tables.every((t) => t.relrowsecurity)).toBe(true);
      for (const table of newTables) {
        const [privileges] = await db`
        select has_table_privilege('app_runtime',${`public.${table}`},'SELECT') as readable,
          has_table_privilege('app_runtime',${`public.${table}`},'INSERT') as insertable,
          has_table_privilege('app_runtime',${`public.${table}`},'DELETE') as deletable`;
        expect(privileges).toEqual({
          readable: true,
          insertable: !readOnlyTables.has(table),
          deletable: deletableTables.has(table),
        });
        const [{ count }] =
          await db`select count(*)::int as count from pg_policies where schemaname='public' and tablename=${table}`;
        expect(count).toBeGreaterThan(0);
      }
      // NOB-129 (0126): arquivo do GED vinculado a registro de empresa segue a RLS do registro.
      const [{ linkedScope }] =
        await db`select count(*)::int as "linkedScope" from pg_policies
      where schemaname='public' and tablename='documents' and policyname='documents_linked_entity_scope'
        and permissive='RESTRICTIVE' and cmd='ALL'`;
      expect(linkedScope).toBe(1);
      const [{ invalid }] = await db`select count(*)::int as invalid from pg_constraint
      where contype='f' and conrelid in (select oid from pg_class where relname in ${db(newTables)}) and not convalidated`;
      expect(invalid).toBe(0);
    }

    it("applies the official journal from an empty database and is idempotent", async () => {
      await isolated(async (db) => {
        await migrate(drizzle(db), { migrationsFolder: folder });
        await assertFinal(db);
        await migrate(drizzle(db), { migrationsFolder: folder });
        await assertFinal(db);
      });
    }, 120_000);

    it("upgrades 0056 to 0059 preserving NOB-98 and Medicine Lote 01 records", async () => {
      const baseline = fs.mkdtempSync(path.join(os.tmpdir(), "pgr-0056-"));
      try {
        fs.mkdirSync(path.join(baseline, "meta"));
        const entries = journal.entries.filter((e) => e.idx <= 56);
        fs.writeFileSync(
          path.join(baseline, "meta/_journal.json"),
          JSON.stringify({ ...journal, entries }),
        );
        for (const entry of entries)
          fs.copyFileSync(
            path.join(folder, `${entry.tag}.sql`),
            path.join(baseline, `${entry.tag}.sql`),
          );
        await isolated(async (db) => {
          await migrate(drizzle(db), { migrationsFolder: baseline });
          await seedPgrBase(db);
          await seedMedicine(db);
          await db`insert into medical_risk_sources (org_id,company_id,kind,title,version,reference,fingerprint,registered_by)
          select org_id,id,'external','Migration fixture','1','Fictitious reference','migration-fixture','fixture'
          from companies where org_id='org_a' limit 1`;
          const oldTables = [
            "companies",
            "employees",
            "company_modules",
            "pgr",
            "risks",
            "risk_assessments",
            "health_exams",
            "medical_risk_sources",
          ];
          // Colunas acrescentadas ou esvaziadas depois da 0056 ficam fora da comparação e são
          // conferidas à parte (`notes` vai para o prontuário segregado na 0067, NOB-155).
          const addedColumns: Record<string, string[]> = {
            health_exams: [
              "notes",
              "company_id",
              "company_origin",
              "company_origin_confirmed_by",
              "company_origin_confirmed_at",
              "company_origin_note",
              // NOB-110 (0097): modalidade do exame clínico; legado fica NULL (nada é presumido)
              // e o ASO bloqueia até a equipe informar.
              "clinical_exam_modality",
              // NOB-110 (0108): anulação auditada no lugar de DELETE; legado fica sem anulação.
              "annulled_at",
              "annulled_by",
              "annulment_reason",
            ],
            // NOB-111 (0079): proveniência do PGR externo; legado fica vazio, nada é presumido.
            medical_risk_sources: ["document_date", "prepared_by", "review_due_on"],
            // NOB-110 (F6c1, 0120): inscrição da empresa (CNPJ ou CAEPF); legado fica `cnpj`, sem
            // CAEPF nem CPF do empregador (nada é presumido). Conferido à parte abaixo.
            companies: ["registration_type", "caepf", "employer_cpf"],
            risks: ["deleted_at", "deleted_by"],
            risk_assessments: [
              "pending_validation",
              "validated_at",
              "validated_by",
              "activity_in_progress",
              "immediate_action",
              "immediate_action_description",
            ],
          };
          const read = async () => {
            const records: Record<string, unknown> = {};
            for (const table of oldTables) {
              const row = (addedColumns[table] ?? []).reduce(
                (expr, column) => `${expr} - '${column}'`,
                "to_jsonb(t)",
              );
              records[table] = await db.unsafe(
                `select ${row} as data from public."${table}" t order by (${row})::text`,
              );
            }
            return records;
          };
          const before = await read();
          const notesBefore = await db<
            { id: string; org_id: string; notes: string; updated_at: Date }[]
          >`select id, org_id, notes, updated_at from health_exams where notes is not null order by id`;
          await migrate(drizzle(db), { migrationsFolder: folder });
          await assertFinal(db);
          expect(await read()).toEqual(before);
          expect(
            await db`select count(*)::int as n from companies where registration_type <> 'cnpj' or caepf is not null or employer_cpf is not null`,
          ).toEqual([{ n: 0 }]);
          expect(
            await db`select count(*)::int as n from risk_assessments where activity_in_progress is not null or immediate_action is not null or immediate_action_description is not null`,
          ).toEqual([{ n: 0 }]);
          expect(
            await db`select count(*)::int as n from medical_risk_sources where document_date is not null or prepared_by is not null or review_due_on is not null`,
          ).toEqual([{ n: 0 }]);
          expect(
            await db`select count(*)::int as n from risks where deleted_at is not null or deleted_by is not null`,
          ).toEqual([{ n: 0 }]);
          expect(
            await db`select count(*) filter (where pending_validation or validated_at is not null or validated_by is not null)::int as n, count(*)::int as total from risk_assessments`,
          ).toEqual([{ n: 0, total: 2 }]);
          // NOB-152 (MED-07): exames antigos ficam sem empresa de origem (não comprovada); nada é
          // presumido a partir do vínculo atual do funcionário.
          const [{ unverified, total }] =
            await db`select count(*) filter (where company_id is null and company_origin is null)::int as unverified, count(*)::int as total from health_exams`;
          expect(total).toBeGreaterThan(0);
          expect(unverified).toBe(total);
          // NOB-110 (0108): nenhum exame antigo fica anulado pelo upgrade.
          expect(
            await db`select count(*)::int as n from health_exams where annulled_at is not null or annulled_by is not null or annulment_reason is not null`,
          ).toEqual([{ n: 0 }]);
          // NOB-155: cada observação antiga está no prontuário do mesmo exame e tenant, sem perda,
          // sem autoria presumida, com a data da última alteração do exame; o campo antigo ficou vazio.
          expect(notesBefore.length).toBeGreaterThan(0);
          const moved = await db<
            {
              health_exam_id: string;
              org_id: string;
              content: string;
              recorded_at: Date;
              authored_by_medico_id: string | null;
              recorded_by: string | null;
            }[]
          >`select health_exam_id, org_id, content, recorded_at, authored_by_medico_id, recorded_by
            from health_exam_clinical_notes where origin = 'legacy_exam_notes' order by health_exam_id`;
          expect(
            moved.map((m) => ({
              id: m.health_exam_id,
              org_id: m.org_id,
              notes: m.content,
              updated_at: m.recorded_at,
            })),
          ).toEqual(notesBefore);
          expect(
            moved.every(
              (m) => m.authored_by_medico_id === null && m.recorded_by === null,
            ),
          ).toBe(true);
          const [{ residual }] =
            await db`select count(*)::int as residual from health_exams where notes is not null`;
          expect(residual).toBe(0);
          await expect(
            db`update health_exams set notes = 'x' where id = ${notesBefore[0].id}`,
          ).rejects.toMatchObject({ code: "23514" });
          // O papel do app, mesmo no tenant certo e sem vínculo médico, não lê o prontuário.
          const [{ visible }] = await db.begin(async (tx) => {
            await tx`set local role app_runtime`;
            await tx`select set_config('app.current_org', ${notesBefore[0].org_id}, true)`;
            return tx`select count(*)::int as visible from health_exam_clinical_notes`;
          });
          expect(visible).toBe(0);
        });
      } finally {
        // Only remove the exact temporary folder created by this test.
        const resolved = path.resolve(baseline);
        if (
          !resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
          !path.basename(resolved).startsWith("pgr-0056-")
        )
          throw new Error("Invalid migration rehearsal cleanup path.");
        fs.rmSync(resolved, { recursive: true, force: true });
      }
    }, 120_000);

    it("upgrades 0122 to 0123 deriving service_orders.company_id (NOB-110)", async () => {
      const baseline = fs.mkdtempSync(path.join(os.tmpdir(), "pgr-0122-"));
      try {
        fs.mkdirSync(path.join(baseline, "meta"));
        const entries = journal.entries.filter((e) => e.idx <= 122);
        fs.writeFileSync(
          path.join(baseline, "meta/_journal.json"),
          JSON.stringify({ ...journal, entries }),
        );
        for (const entry of entries)
          fs.copyFileSync(
            path.join(folder, `${entry.tag}.sql`),
            path.join(baseline, `${entry.tag}.sql`),
          );
        await isolated(async (db) => {
          await migrate(drizzle(db), { migrationsFolder: baseline });
          await seedPgrBase(db);
          await seedAccessScopeFixtures(db);
          const [ids] = await db<
            {
              company_a: string;
              company_b: string;
              wu_a: string;
              emp_a: string;
              emp_b: string;
            }[]
          >`select
              (select id from companies where org_id='org_a' and cnpj='11222333000181') as company_a,
              (select id from companies where org_id='org_b') as company_b,
              (select id from work_units where org_id='org_a' and name='WU A') as wu_a,
              (select id from employees where org_id='org_a' and full_name <> 'Func A2' limit 1) as emp_a,
              (select id from employees where org_id='org_b' limit 1) as emp_b`;
          const stamp = "2026-01-02T03:04:05Z";
          await db`insert into service_orders
            (org_id, number, title, opened_at, work_unit_id, assigned_employee_id, updated_at) values
            ('org_a', 1, 'obra', '2026-01-01', ${ids.wu_a}, null, ${stamp}),
            ('org_a', 2, 'funcionario', '2026-01-01', null, ${ids.emp_a}, ${stamp}),
            ('org_a', 3, 'sem empresa', '2026-01-01', null, null, ${stamp}),
            ('org_a', 4, 'legado incoerente', '2026-01-01', ${ids.wu_a}, ${ACCESS_IDS.employeeA2}, ${stamp}),
            ('org_b', 1, 'outro escritorio', '2026-01-01', null, ${ids.emp_b}, ${stamp})`;

          await migrate(drizzle(db), { migrationsFolder: folder });
          await assertFinal(db);

          const rows = await db<
            {
              org_id: string;
              number: number;
              company_id: string | null;
            }[]
          >`select org_id, number, company_id from service_orders order by org_id, number`;
          expect(rows.map((r) => [r.org_id, r.number, r.company_id])).toEqual([
            ["org_a", 1, ids.company_a],
            ["org_a", 2, ids.company_a],
            ["org_a", 3, null],
            // Obra prevalece sobre o funcionário no legado incoerente (nada é recusado no upgrade).
            ["org_a", 4, ids.company_a],
            ["org_b", 1, ids.company_b],
          ]);
          // A carga não é edição: updated_at intacto.
          expect(
            await db`select count(*)::int as n from service_orders where updated_at <> ${stamp}::timestamptz`,
          ).toEqual([{ n: 0 }]);
          // O legado incoerente continua mudando de status (o gatilho só revalida troca de obra/funcionário).
          await db`update service_orders set status = 'in_progress' where org_id = 'org_a' and number = 4`;
          // Nova incoerência é recusada.
          await expect(
            db`update service_orders set assigned_employee_id = ${ACCESS_IDS.employeeA2} where org_id = 'org_a' and number = 1`,
          ).rejects.toMatchObject({ code: "23514" });
          // Funções DEFINER sem EXECUTE para PUBLIC.
          const [{ public_exec }] =
            await db`select bool_or(has_function_privilege('public', p.oid, 'EXECUTE')) as public_exec
            from pg_proc p where p.proname in ('service_orders_derive_company', 'service_orders_max_number')`;
          expect(public_exec).toBe(false);
        });
      } finally {
        const resolved = path.resolve(baseline);
        if (
          !resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
          !path.basename(resolved).startsWith("pgr-0122-")
        )
          throw new Error("Invalid migration rehearsal cleanup path.");
        fs.rmSync(resolved, { recursive: true, force: true });
      }
    }, 120_000);

    it("upgrades 0124 to 0125: CRM unique per profession and UF; evidence reference required only for new rows (NOB-121)", async () => {
      const baseline = fs.mkdtempSync(path.join(os.tmpdir(), "pgr-0124-"));
      try {
        fs.mkdirSync(path.join(baseline, "meta"));
        const entries = journal.entries.filter((e) => e.idx <= 124);
        fs.writeFileSync(
          path.join(baseline, "meta/_journal.json"),
          JSON.stringify({ ...journal, entries }),
        );
        for (const entry of entries)
          fs.copyFileSync(
            path.join(folder, `${entry.tag}.sql`),
            path.join(baseline, `${entry.tag}.sql`),
          );
        await isolated(async (db) => {
          await migrate(drizzle(db), { migrationsFolder: baseline });
          await seedPgrBase(db);
          // Legado possível sob (org_id, crm): textos distintos por escritório, com e sem UF.
          const [m1] = await db<{ id: string }[]>`insert into medicos
            (org_id, name, crm, profession, registration_uf) values
            ('org_a', 'Dra. Legado Fictícia', '90001', 'physician', 'MA'),
            ('org_a', 'Dr. Sem UF Fictício', '90002', 'physician', null),
            ('org_a', 'Psicóloga Fictícia', '06/12345', 'psychologist', 'SP'),
            ('org_b', 'Dra. Outro Escritório', '90001', 'physician', null)
            returning id`;
          const [request] = await db<
            { id: string }[]
          >`insert into professional_identity_requests
            (org_id, medico_id, user_id) values ('org_a', ${m1.id}, 'doctor-legacy') returning id`;
          await db`insert into professional_identity_verifications
            (org_id, request_id, medico_id, user_id, crm, registration_uf, method, checklist, registry_source, verified_by, expires_at)
            values ('org_a', ${request.id}, ${m1.id}, 'doctor-legacy', '90001', 'MA', 'live_video',
              '{"identityDocument":true,"professionalDocument":true,"registryStatus":true,"personMatches":true,"accountControl":true}'::jsonb,
              'Consulta fictícia legada', 'verifier-legacy', now() + interval '12 months')`;

          await migrate(drizzle(db), { migrationsFolder: folder });
          await assertFinal(db);

          // Nada colide nem some: a chave nova contém a antiga.
          expect(
            await db`select count(*)::int as n from medicos where org_id in ('org_a','org_b') and crm in ('90001','90002','06/12345')`,
          ).toEqual([{ n: 4 }]);
          const indexes = await db<{ name: string; def: string }[]>`
            select indexname as name, indexdef as def from pg_indexes
            where schemaname = 'public' and tablename = 'medicos' and indexname like 'uq_medicos_org_%'`;
          expect(indexes.map((i) => i.name)).toEqual(["uq_medicos_org_registration"]);
          expect(indexes[0].def).toMatch(
            /\(org_id, profession, registration_uf, crm\) NULLS NOT DISTINCT/,
          );
          await db`insert into medicos (org_id, name, crm, profession, registration_uf)
            values ('org_a', 'Dr. Outra UF Fictício', '90001', 'physician', 'PI')`;
          await expect(
            db`insert into medicos (org_id, name, crm, profession, registration_uf)
              values ('org_a', 'Dr. Repetido Fictício', '90002', 'physician', null)`,
          ).rejects.toMatchObject({ code: "23505" });

          // Verificação legada sem referência fica (NOT VALID); a constraint vale para as novas.
          const [legacy] = await db<{ evidence_ref: string | null }[]>`
            select evidence_ref from professional_identity_verifications where request_id = ${request.id}`;
          expect(legacy.evidence_ref).toBeNull();
          const [constraint] = await db<{ convalidated: boolean; def: string }[]>`
            select convalidated, pg_get_constraintdef(oid) as def from pg_constraint
            where conname = 'ck_identity_verifications_evidence_ref'`;
          expect(constraint.convalidated).toBe(false);
          expect(constraint.def).toMatch(/evidence_ref IS NOT NULL/);
          await expect(
            db`update professional_identity_verifications set registry_source = 'Consulta fictícia editada'
              where request_id = ${request.id}`,
          ).rejects.toMatchObject({ code: "23514" });
        });
      } finally {
        const resolved = path.resolve(baseline);
        if (
          !resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
          !path.basename(resolved).startsWith("pgr-0124-")
        )
          throw new Error("Invalid migration rehearsal cleanup path.");
        fs.rmSync(resolved, { recursive: true, force: true });
      }
    }, 120_000);

    it("upgrades 0125 to 0126 in a second migrator run, as a deploy does (NOB-129)", async () => {
      // O migrator só roda o que tiver `when` maior que o último `created_at` do banco. Em duas
      // rodadas (banco já na 0125, depois o journal inteiro), um `when` fora de ordem faria a 0126
      // ser pulada sem aviso.
      const baseline = fs.mkdtempSync(path.join(os.tmpdir(), "pgr-0125-"));
      try {
        fs.mkdirSync(path.join(baseline, "meta"));
        const entries = journal.entries.filter((e) => e.idx <= 125);
        fs.writeFileSync(
          path.join(baseline, "meta/_journal.json"),
          JSON.stringify({ ...journal, entries }),
        );
        for (const entry of entries)
          fs.copyFileSync(
            path.join(folder, `${entry.tag}.sql`),
            path.join(baseline, `${entry.tag}.sql`),
          );
        await isolated(async (db) => {
          await migrate(drizzle(db), { migrationsFolder: baseline });
          const policy = () => db`select permissive, cmd from pg_policies
            where schemaname='public' and tablename='documents'
              and policyname='documents_linked_entity_scope'`;
          expect(await policy()).toEqual([]);
          await migrate(drizzle(db), { migrationsFolder: folder });
          expect(await policy()).toEqual([{ permissive: "RESTRICTIVE", cmd: "ALL" }]);
          await assertFinal(db);
        });
      } finally {
        const resolved = path.resolve(baseline);
        if (
          !resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
          !path.basename(resolved).startsWith("pgr-0125-")
        )
          throw new Error("Invalid migration rehearsal cleanup path.");
        fs.rmSync(resolved, { recursive: true, force: true });
      }
    }, 120_000);

    it("upgrades 0128 to the latest keeping medical_risk_basis_digest of an existing PGR basis", async () => {
      const baseline = fs.mkdtempSync(path.join(os.tmpdir(), "pgr-0128-"));
      try {
        fs.mkdirSync(path.join(baseline, "meta"));
        const entries = journal.entries.filter((e) => e.idx <= 128);
        fs.writeFileSync(
          path.join(baseline, "meta/_journal.json"),
          JSON.stringify({ ...journal, entries }),
        );
        for (const entry of entries)
          fs.copyFileSync(
            path.join(folder, `${entry.tag}.sql`),
            path.join(baseline, `${entry.tag}.sql`),
          );
        await isolated(async (db) => {
          await migrate(drizzle(db), { migrationsFolder: baseline });
          await seedPgrBase(db);
          await db`insert into medical_risk_sources (org_id, company_id, kind, title, version, reference, origin_pgr_id, fingerprint, registered_by)
            values ('org_a', ${PGR_IDS.companyA}, 'internal', 'PGR', '1', 'PGR:1', ${PGR_IDS.pgrA}, 'fp-digest', 'staff')`;
          const digest = async () => {
            const [row] = await db<{ digest: string }[]>`
              select public.medical_risk_basis_digest('org_a', ${PGR_IDS.companyA}::uuid) as digest`;
            return row.digest;
          };
          const previewDigest = await digest();
          const [{ risks }] = await db<{ risks: number }[]>`
            select count(*)::int as risks from risks r join pgr_ges pg on pg.ges_id = r.ges_id
            where pg.pgr_id = ${PGR_IDS.pgrA}`;
          expect(risks).toBeGreaterThan(0);

          await migrate(drizzle(db), { migrationsFolder: folder });
          await assertFinal(db);

          expect(await digest()).toBe(previewDigest);
          const [{ signable }] = await db<{ signable: boolean }[]>`
            select ${previewDigest}::text = public.medical_risk_basis_digest('org_a', ${PGR_IDS.companyA}::uuid) as signable`;
          expect(signable).toBe(true);
        });
      } finally {
        const resolved = path.resolve(baseline);
        if (
          !resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
          !path.basename(resolved).startsWith("pgr-0128-")
        )
          throw new Error("Invalid migration rehearsal cleanup path.");
        fs.rmSync(resolved, { recursive: true, force: true });
      }
    }, 300_000);

    it("upgrades 0126 to 0127: accidents_max_number is a locked-down DEFINER (resíduo F7)", async () => {
      const baseline = fs.mkdtempSync(path.join(os.tmpdir(), "pgr-0126-"));
      try {
        fs.mkdirSync(path.join(baseline, "meta"));
        const entries = journal.entries.filter((e) => e.idx <= 126);
        fs.writeFileSync(
          path.join(baseline, "meta/_journal.json"),
          JSON.stringify({ ...journal, entries }),
        );
        for (const entry of entries)
          fs.copyFileSync(
            path.join(folder, `${entry.tag}.sql`),
            path.join(baseline, `${entry.tag}.sql`),
          );
        await isolated(async (db) => {
          await migrate(drizzle(db), { migrationsFolder: baseline });
          const fn = () => db<
            {
              prosecdef: boolean;
              proconfig: string[] | null;
              public_exec: boolean;
              runtime_exec: boolean;
            }[]
          >`select p.prosecdef, p.proconfig,
              has_function_privilege('public', p.oid, 'EXECUTE') as public_exec,
              has_function_privilege('app_runtime', p.oid, 'EXECUTE') as runtime_exec
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'accidents_max_number'`;
          expect(await fn()).toEqual([]);
          // Segunda rodada do migrator, como no deploy: a 0127 não pode ser pulada.
          await migrate(drizzle(db), { migrationsFolder: folder });
          expect(await fn()).toEqual([
            {
              prosecdef: true,
              proconfig: ["search_path=public, pg_temp"],
              public_exec: false,
              runtime_exec: true,
            },
          ]);
          // Recusa outro escritório (42501) e devolve só o maior número da sessão.
          await expect(
            db.begin(async (tx) => {
              await tx`select set_config('app.current_org', 'org_a', true)`;
              return tx`select public.accidents_max_number('org_b')`;
            }),
          ).rejects.toMatchObject({ code: "42501" });
          await assertFinal(db);
        });
      } finally {
        const resolved = path.resolve(baseline);
        if (
          !resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) ||
          !path.basename(resolved).startsWith("pgr-0126-")
        )
          throw new Error("Invalid migration rehearsal cleanup path.");
        fs.rmSync(resolved, { recursive: true, force: true });
      }
    }, 120_000);

    const rehearsalDirs: string[] = [];
    afterEach(() => {
      for (const dir of rehearsalDirs.splice(0))
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it("upgrades to the deadline-per-classification migration keeping the signed PCMSO digest", async () => {
      const target = journal.entries.find((e) =>
        e.tag.endsWith("_prazo_por_classificacao"),
      );
      expect(target).toBeDefined();
      const upTo = target?.idx ?? 0;
      const baseline = fs.mkdtempSync(path.join(os.tmpdir(), "pgr-prazo-"));
      rehearsalDirs.push(baseline);
      fs.mkdirSync(path.join(baseline, "meta"));
      const entries = journal.entries.filter((e) => e.idx < upTo);
      fs.writeFileSync(
        path.join(baseline, "meta/_journal.json"),
        JSON.stringify({ ...journal, entries }),
      );
      for (const entry of entries)
        fs.copyFileSync(
          path.join(folder, `${entry.tag}.sql`),
          path.join(baseline, `${entry.tag}.sql`),
        );
      await isolated(async (db) => {
        await migrate(drizzle(db), { migrationsFolder: baseline });
        await seedPgrBase(db);
        await db`insert into medical_risk_sources (org_id,company_id,kind,title,version,reference,fingerprint,registered_by,origin_pgr_id)
          values ('org_a',${PGR_IDS.companyA},'internal','PGR fictício','1','Referência fictícia','fixture-prazo','fixture',${PGR_IDS.pgrA})`;
        const digest = async () =>
          (
            await db<
              { d: string }[]
            >`select public.medical_risk_basis_digest('org_a', ${PGR_IDS.companyA}) as d`
          )[0]?.d;
        const before = await digest();
        await migrate(drizzle(db), { migrationsFolder: folder });
        expect(await digest()).toBe(before);
        await db`update risk_assessments set activity_in_progress = true, immediate_action = 'activity_stopped'
          where id = ${PGR_IDS.riskAssessmentA}`;
        expect(await digest()).not.toBe(before);
      });
    }, 120_000);
  },
);
