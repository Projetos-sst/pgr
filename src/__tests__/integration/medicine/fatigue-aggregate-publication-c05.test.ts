/**
 * NOB-110 (auditoria C-05, reprodução R-04 invertida): agregado publicado da fadiga.
 * Programa com grupo mínimo 3, mês FECHADO com 4 check-ins (um trabalhador só no dia 1). O owner lê
 * os agregados (primeira leitura = publicação do instantâneo); o coordenador tenta mudar o início do
 * período para o dia 2; o owner lê de novo. Esperado: a mudança é recusada (app e banco), a segunda
 * leitura é idêntica à primeira e o valor do check-in do dia 1 NÃO sai por diferença (4A − 3B).
 * Controle: a mesma mudança feita ANTES da primeira leitura é aceita (nada foi publicado).
 * Também: check-in no mês publicado recusado (app e SQL direto), instantâneo imutável, coorte fora
 * do GRANT, grupo mínimo novo não é retroativo, nova versão só com outra versão das regras (mesma
 * janela, grupo mínimo e coorte), outro tenant, cliente e ausência de tenant. Dados fictícios.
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
import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  createCheckin,
  createDraft,
  getAggregates,
  publishVersion,
  saveProgram,
} from "@/shared/server/medicine/fatigue-program-core";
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
const coordinator: TenantContext = { ...owner, userId: "coord", role: "collaborator" };
const COORDINATOR = "aaaaaaaa-0000-4000-8000-0000000000d1";
const W = [
  I.employeeA,
  "11111111-1111-1111-1111-11111111e010",
  "11111111-1111-1111-1111-11111111e020",
  "11111111-1111-1111-1111-11111111e030",
];
const today = todayInSaoPaulo();
const monthsBack = (n: number) => {
  const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};
const CLOSED = monthsBack(2);
const programInput = {
  objective: "Acompanhar sono e jornada (objetivo fictício C-05).",
  scope: "company",
  periodStart: `${monthsBack(3)}-01`,
  minGroupSize: 3,
};
const questionsInput = {
  questions: [
    { kind: "scale_0_10", text: "Pergunta fictícia de escala" },
    { kind: "yes_no", text: "Pergunta fictícia de sim ou não" },
    { kind: "hours", text: "Pergunta fictícia de horas", sourceNote: "Fonte fictícia" },
  ],
};
const target = { scale: 9, yes: true, hours: 10 };
const others = [
  { scale: 1, yes: true, hours: 5 },
  { scale: 3, yes: false, hours: 6 },
  { scale: 5, yes: false, hours: 7 },
];

/** Erro do Postgres por trás do erro do Drizzle (cadeia `cause`). */
const pgError = (e: unknown): unknown => {
  let current = e as { code?: unknown; cause?: unknown } | undefined;
  for (let i = 0; i < 5 && current; i++) {
    if (typeof current.code === "string" && /^[0-9A-Z]{5}$/.test(current.code))
      return current;
    current = current.cause as typeof current;
  }
  return e;
};
type Aggregates = Awaited<ReturnType<typeof getAggregates>>;
const pick = (agg: Aggregates) =>
  agg.questions.map((q) => ({
    kind: q.kind,
    status: q.company?.status,
    workers: q.company?.workers,
    stats: q.company?.stats,
  }));
const stat = (cell: ReturnType<typeof pick>[number], key: string) =>
  (cell.stats as Record<string, number> | null)?.[key];
/** O que o owner deduziria do check-in do dia 1 pela diferença entre as duas leituras. */
const differencing = (
  before: ReturnType<typeof pick>,
  after: ReturnType<typeof pick>,
) => ({
  scale: 4 * stat(before[0], "mean")! - 3 * stat(after[0], "mean")!,
  yes: stat(before[1], "yes")! - stat(after[1], "yes")!,
  no: stat(before[1], "no")! - stat(after[1], "no")!,
  hours: 4 * stat(before[2], "mean")! - 3 * stat(after[2], "mean")!,
});

(enabled ? describe : describe.skip)(
  "C-05: agregado publicado da fadiga não muda depois de lido",
  () => {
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
      jest.clearAllMocks();
      await seedPgrBase(admin);
      await admin`insert into users (id,email) values ('owner','o@example.test'),('coord','c@example.test'),('client','cl@example.test'),('owner-b','ob@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','coord','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
      await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '91001', 'physician', 'active')`;
      await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner')`;
      for (const [index, id] of W.slice(1).entries())
        await admin`insert into employees (id, org_id, company_id, ges_id, job_role_id, full_name, cpf)
        values (${id}, 'org_a', ${I.companyA}, ${I.gesA}, ${I.jobRoleA}, ${`Trabalhador Fictício C05 ${index + 1}`}, ${`5550000005${index}`})`;
      await link(owner, COORDINATOR, {
        userId: "coord",
        reason: "Coordenadora fictícia.",
      });
      process.env.APP_ENV = "local";
      process.env.DEV_API_AUTH_BYPASS = "true";
      (requireOfficeStaff as jest.Mock).mockResolvedValue(owner);
    });

    const asRuntime = <T>(
      actor: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
      org: string | null = "org_a",
    ) =>
      runtime.begin(async (tx) => {
        if (org !== null) await tx`select set_config('app.current_org', ${org}, true)`;
        await tx`select set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      }) as Promise<T>;

    /** Programa, questionário publicado e os 4 check-ins do mês fechado (W1 só no dia 1). */
    async function scenario() {
      const program = await saveProgram(coordinator, I.companyA, programInput);
      const draft = await createDraft(coordinator, I.companyA, questionsInput);
      const version = await publishVersion(coordinator, I.companyA, draft.id);
      const answers = (v: { scale: number; yes: boolean; hours: number }) =>
        version.questions.map((q: { id: string; kind: string }) => ({
          questionId: q.id,
          value:
            q.kind === "scale_0_10" ? v.scale : q.kind === "yes_no" ? v.yes : v.hours,
        }));
      await createCheckin(coordinator, I.companyA, {
        employeeId: W[0],
        checkinDate: `${CLOSED}-01`,
        answers: answers(target),
      });
      for (const [i, v] of others.entries())
        await createCheckin(coordinator, I.companyA, {
          employeeId: W[i + 1],
          checkinDate: `${CLOSED}-04`,
          answers: answers(v),
        });
      // Registrados dentro do prazo do mês (o gatilho grava a hora real; o teste a recua).
      await admin`update fatigue_checkins set recorded_at = ${`${CLOSED}-20T12:00:00-03:00`}::timestamptz where to_char(checkin_date, 'YYYY-MM') = ${CLOSED}`;
      return { program, version, answers };
    }

    it("R-04 invertida: depois da publicação, mudar o início do período é recusado e o dia 1 não sai por diferença", async () => {
      const { program } = await scenario();
      const A = await getAggregates(owner, I.companyA, CLOSED);
      const before = pick(A);
      expect(before.map((c) => [c.status, c.workers])).toEqual([
        ["ok", 4],
        ["ok", 4],
        ["ok", 4],
      ]);
      expect(A.publication).toMatchObject({
        version: 1,
        rulesVersion: 1,
        windowStart: `${CLOSED}-01`,
      });

      // App: a mudança que tiraria o dia 1 da janela publicada é recusada.
      await expect(
        saveProgram(coordinator, I.companyA, {
          ...programInput,
          periodStart: `${CLOSED}-02`,
        }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      // Banco: o mesmo UPDATE por SQL direto do app_runtime (coordenador) é recusado.
      await expect(
        asRuntime(
          "coord",
          (tx) =>
            tx`update fatigue_programs set period_start = ${`${CLOSED}-02`}::date, updated_by = 'coord' where id = ${program.id}`,
        ),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "fatigue_programs_published_window",
      });
      // Nem o owner do banco muda a janela de mês publicado.
      await expect(
        admin`update fatigue_programs set period_start = ${`${CLOSED}-02`}::date where id = ${program.id}`,
      ).rejects.toMatchObject({ constraint_name: "fatigue_programs_published_window" });

      const B = await getAggregates(owner, I.companyA, CLOSED);
      const after = pick(B);
      expect(after).toEqual(before);
      expect(B.publication).toEqual(A.publication);
      // A diferença entre as duas leituras não revela nada: o check-in do dia 1 não é deduzido.
      const derived = differencing(before, after);
      expect(derived).not.toEqual(target);
      expect([derived.yes, derived.no]).toEqual([0, 0]);
      // Mudança que não toca a janela publicada (fim do período no futuro) continua permitida.
      await expect(
        saveProgram(coordinator, I.companyA, {
          ...programInput,
          periodEnd: "2099-12-31",
        }),
      ).resolves.toMatchObject({ periodEnd: "2099-12-31" });
    });

    it("controle: a mesma mudança feita antes da primeira leitura é aceita (nada publicado)", async () => {
      await scenario();
      const saved = await saveProgram(coordinator, I.companyA, {
        ...programInput,
        periodStart: `${CLOSED}-02`,
      });
      expect(saved.periodStart).toBe(`${CLOSED}-02`);
      const first = await getAggregates(owner, I.companyA, CLOSED);
      // Só existe um agregado publicado do mês (n = 3): não há leitura anterior para comparar.
      expect(pick(first).map((c) => c.workers)).toEqual([3, 3, 3]);
      expect(first.publication).toMatchObject({
        version: 1,
        windowStart: `${CLOSED}-02`,
      });
      const [row] =
        await admin`select count(*)::int as n from fatigue_aggregate_publications`;
      expect(row.n).toBe(1);
    });

    it("check-in e correção no mês publicado: recusados no app e no banco; o instantâneo é imutável e a coorte não é legível", async () => {
      const { program, version, answers } = await scenario();
      const A = await getAggregates(owner, I.companyA, CLOSED);
      await expect(
        createCheckin(coordinator, I.companyA, {
          employeeId: W[1],
          checkinDate: `${CLOSED}-10`,
          answers: answers(target),
        }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      const [checkin] =
        await admin`select id from fatigue_checkins where employee_id = ${W[1]}`;
      await expect(
        createCheckin(coordinator, I.companyA, {
          employeeId: W[1],
          checkinDate: `${monthsBack(1)}-01`,
          supersedesId: checkin.id,
          answers: answers(target),
        }),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      // SQL direto do app_runtime (coordenador, com policy satisfeita): o gatilho recusa.
      await expect(
        asRuntime(
          "coord",
          (tx) =>
            tx`insert into fatigue_checkins (org_id, company_id, program_id, version_id, employee_id, checkin_date, recorded_by_medico_id, recorded_by)
          values ('org_a', ${I.companyA}, ${program.id}, ${version.id}, ${W[1]}, ${`${CLOSED}-11`}::date, ${COORDINATOR}, 'coord')`,
        ),
      ).rejects.toMatchObject({
        code: "23514",
        constraint_name: "fatigue_checkins_published_month",
      });
      // Check-in fora do mês publicado continua normal.
      await expect(
        createCheckin(coordinator, I.companyA, {
          employeeId: W[1],
          checkinDate: today,
          answers: answers(target),
        }),
      ).resolves.toMatchObject({ employeeId: W[1] });

      // Instantâneo: sem UPDATE para o app_runtime; nem o owner altera (gatilho).
      await expect(
        asRuntime(
          "owner",
          (tx) => tx`update fatigue_aggregate_publications set min_group_size = 10`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        admin`update fatigue_aggregate_publications set min_group_size = 10`,
      ).rejects.toMatchObject({
        constraint_name: "fatigue_aggregate_publication_immutable",
      });
      // Sem INSERT direto (a publicação é da função) e sem leitura da coorte.
      await expect(
        asRuntime(
          "owner",
          (tx) =>
            tx`insert into fatigue_aggregate_publications (org_id, company_id, program_id, month, version, rules_version, window_start, window_end, deadline, min_group_size, cohort_size, cohort_digest, cells, published_by)
          values ('org_a', ${I.companyA}, ${program.id}, ${`${monthsBack(3)}-01`}::date, 1, 1, ${`${monthsBack(3)}-01`}::date, ${`${monthsBack(3)}-02`}::date, now(), 3, 0, 'x', '[]'::jsonb, 'owner')`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      for (const column of ["cohort_size", "cohort_digest"])
        await expect(
          asRuntime("owner", (tx) =>
            tx.unsafe(`select ${column} from fatigue_aggregate_publications`),
          ),
        ).rejects.toMatchObject({ code: "42501" });
      // A leitura direta da função devolve o instantâneo (igual ao app), nunca o recálculo.
      const direct = (await asRuntime(
        "owner",
        (tx) =>
          tx`select count(*)::int as n from fatigue_program_aggregate_cells(${program.id}::uuid, ${`${CLOSED}-01`}::date)`,
      )) as unknown as { n: number }[];
      // Empresa e GES A (os 4 no mesmo GES), por pergunta.
      expect(direct[0].n).toBe(6);
      expect(await getAggregates(owner, I.companyA, CLOSED)).toEqual(A);
      // As funções internas de cálculo não são executáveis pelo app_runtime.
      await expect(
        asRuntime(
          "owner",
          (tx) =>
            tx`select * from fatigue_aggregate_compute('org_a', ${program.id}::uuid, ${`${CLOSED}-01`}::date, ${`${CLOSED}-28`}::date, now(), 3)`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("grupo mínimo novo não é retroativo; nova versão só com outra versão das regras, sobre a mesma coorte", async () => {
      const { program } = await scenario();
      const A = await getAggregates(owner, I.companyA, CLOSED);
      // Grupo mínimo maior (5 > 4 trabalhadores) vale só para meses ainda não publicados.
      await saveProgram(coordinator, I.companyA, { ...programInput, minGroupSize: 5 });
      const B = await getAggregates(owner, I.companyA, CLOSED);
      expect(pick(B)).toEqual(pick(A));
      expect(B.minGroupSize).toBe(3);

      // Instantâneo de uma versão anterior das regras (simulada pelo owner, sem gatilhos): a leitura
      // publica a versão 2 com a mesma janela, o mesmo grupo mínimo e a mesma coorte.
      await admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update fatigue_aggregate_publications set rules_version = 0`;
      });
      const C = await getAggregates(owner, I.companyA, CLOSED);
      expect(C.publication).toMatchObject({ version: 2, rulesVersion: 1 });
      expect(pick(C)).toEqual(pick(A));
      const rows =
        await admin`select version, rules_version, window_start::text as ws, window_end::text as we, min_group_size, cohort_size, cohort_digest
      from fatigue_aggregate_publications where program_id = ${program.id} order by version`;
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({
        ws: rows[0].ws,
        we: rows[0].we,
        min_group_size: 3,
        cohort_size: 4,
        cohort_digest: rows[0].cohort_digest,
      });

      // Coorte diferente da publicada (dado apagado por fora): a nova versão é recusada.
      await admin.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update fatigue_aggregate_publications set rules_version = 0 where version = 2`;
        await tx`delete from fatigue_checkin_answers where checkin_id in (select id from fatigue_checkins where employee_id = ${W[0]})`;
        await tx`delete from fatigue_checkins where employee_id = ${W[0]}`;
      });
      const error = await getAggregates(owner, I.companyA, CLOSED).catch(
        (e: unknown) => e,
      );
      expect(pgError(error)).toMatchObject({
        code: "23514",
        constraint_name: "fatigue_aggregate_cohort_changed",
      });
    });

    it("outro tenant, cliente e sessão sem tenant: nada é lido nem publicado; funções auxiliares recusam (M-01)", async () => {
      const { program } = await scenario();
      const cells = (actor: string, org: string | null) =>
        asRuntime(
          actor,
          (tx) =>
            tx`select * from fatigue_program_aggregate_cells(${program.id}::uuid, ${`${CLOSED}-01`}::date)`,
          org,
        ) as unknown as Promise<unknown[]>;
      expect(await cells("owner-b", "org_b")).toHaveLength(0);
      expect(await cells("client", "org_a")).toHaveLength(0);
      expect(await cells("owner", null)).toHaveLength(0);
      expect(await cells("owner", "")).toHaveLength(0);
      const [none] =
        await admin`select count(*)::int as n from fatigue_aggregate_publications`;
      expect(none.n).toBe(0);
      await expect(
        getAggregates({ ...owner, tenantId: "org_b", userId: "owner-b" }, I.companyA),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      for (const org of [null, "", "org_b"]) {
        await expect(
          asRuntime(
            "owner",
            (tx) =>
              tx`select public.fatigue_month_published('org_a', ${program.id}::uuid, ${`${CLOSED}-01`}::date)`,
            org,
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          asRuntime(
            "owner",
            (tx) =>
              tx`select public.fatigue_published_window_changed('org_a', ${program.id}::uuid, ${`${CLOSED}-02`}::date, null)`,
            org,
          ),
        ).rejects.toMatchObject({ code: "42501" });
      }
      // Cliente lê nada do instantâneo, mesmo depois da publicação pelo escritório.
      await getAggregates(owner, I.companyA, CLOSED);
      const visible = (actor: string) =>
        asRuntime(
          actor,
          (tx) => tx`select count(*)::int as n from fatigue_aggregate_publications`,
        ).then((r) => (r as unknown as { n: number }[])[0].n);
      expect(await visible("owner")).toBe(1);
      expect(await visible("client")).toBe(0);
    });
  },
);
