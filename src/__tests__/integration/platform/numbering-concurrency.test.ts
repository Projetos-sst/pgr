/**
 * Revisão F13R (P1): numeração sequencial por escritório sob concorrência REAL. Os 5
 * repositórios que numeram no servidor (acidentes, OS, planos de inspeção, fatores
 * psicossociais, catálogo de treinamentos) "travavam" com `select id from orgs … for update`,
 * que sob `app_runtime` não trava nada (`orgs` tem RLS sem policy para esse papel: 0 linhas).
 * Duas criações simultâneas liam o mesmo máximo e a segunda caía em 23505 (DUPLICATE).
 *
 * Determinismo: cada criação roda no código real do repositório, cada uma na SUA conexão (o
 * módulo `db` é carregado duas vezes com `jest.isolateModules`; o pool de cada um tem max 1). Uma
 * terceira conexão (owner) segura A MESMA chave de advisory lock que o repositório usa
 * (`<tabela>-number:<org>`), e só a solta quando as DUAS criações estão esperando essa chave
 * (`pg_locks`, advisory não concedido). Ao soltar, elas passam uma de cada vez → números distintos.
 * Sem a trava no repositório (o `FOR UPDATE` antigo em `orgs`), ninguém espera a chave: a espera
 * estoura o prazo curto e o teste falha com mensagem clara.
 *
 * Nada de LOCK TABLE: com integração em paralelo, um lock de tabela enfileirava os
 * `TRUNCATE orgs … CASCADE` dos helpers das outras suítes (timeouts de 30 s nelas). A chave
 * advisory só afeta quem numera ESTA entidade neste org. Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

import { accidentCreateSchema } from "@/shared/domains/safety/accident";
import { serviceOrderCreateSchema } from "@/shared/domains/safety/service-order";
import { inspectionPlanInputSchema } from "@/shared/domains/inspections/plans";
import { psychosocialRiskFactorInputSchema } from "@/shared/domains/psychosocial/risk-factors";
import { trainingCatalogInputSchema } from "@/shared/domains/pgr/trainings";

import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

type Create = () => Promise<unknown>;

/** Escritório dos dados do teste (seed `pgr-seed`). */
const ORG = "org_a";
/** Prazo para as duas criações chegarem à fila da chave advisory. */
const WAIT_DEADLINE_MS = 5_000;
type Isolated = { create: Create; close: () => Promise<void> };

/** O repositório e o seu próprio `db` (uma conexão) num registro de módulos isolado. */
function isolated(load: () => Create): Isolated {
  let create!: Create;
  let close!: () => Promise<void>;
  jest.isolateModules(() => {
    create = load();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { db } = require("@/shared/db") as typeof import("@/shared/db");
    // O drizzle guarda o cliente postgres-js em `$client` (o tipo exportado de `db` não o expõe).
    const client = (db as unknown as { $client: ReturnType<typeof postgres> }).$client;
    close = () => client.end({ timeout: 5 });
  });
  return { create, close };
}

/* eslint-disable @typescript-eslint/no-require-imports */
const ENTITIES: { table: string; load: () => Create }[] = [
  {
    table: "accidents",
    load: () => {
      const repo = require("@/shared/db/repositories/accidents");
      const values = accidentCreateSchema.parse({
        companyId: I.companyA,
        occurredAt: "2026-07-10T14:30:00Z",
        type: "typical",
        category: "without_leave",
        severity: "minor",
      });
      return () => repo.createAccident(ORG, values);
    },
  },
  {
    table: "service_orders",
    load: () => {
      const repo = require("@/shared/db/repositories/service-orders");
      const values = serviceOrderCreateSchema.parse({
        title: "OS concorrente",
        openedAt: "2026-07-10",
      });
      return () => repo.createServiceOrder(ORG, values);
    },
  },
  {
    table: "inspection_plans",
    load: () => {
      const repo = require("@/shared/db/repositories/inspection-plans");
      const values = inspectionPlanInputSchema.parse({
        type: "vehicular",
        subtype: "Caminhão",
        title: "Checklist concorrente",
        description: "Diário",
        items: [{ description: "Freios", defaultValue: true }],
      });
      return () => repo.createPlan(ORG, values);
    },
  },
  {
    table: "psychosocial_risk_factors",
    load: () => {
      const repo = require("@/shared/db/repositories/psychosocial-risk-factors");
      const values = psychosocialRiskFactorInputSchema.parse({
        name: "Sobrecarga concorrente",
        gesId: I.gesA,
        level: "high",
        assessmentMethod: "Questionário",
        status: "in_action",
      });
      return () => repo.createPsychosocialRiskFactor(ORG, values);
    },
  },
  {
    table: "training_catalog",
    load: () => {
      const repo = require("@/shared/db/repositories/training-catalog");
      let n = 0;
      return () => {
        n += 1;
        const values = trainingCatalogInputSchema.parse({
          name: `Treinamento concorrente ${Math.random()} ${n}`,
          workloadHours: "8",
          periodicity: "annual",
        });
        return repo.createTrainingCatalog(ORG, values);
      };
    },
  },
];
/* eslint-enable @typescript-eslint/no-require-imports */

(shouldRun ? describe : describe.skip)(
  "numeração por escritório — concorrência real",
  () => {
    let admin: ReturnType<typeof postgres>;
    let watcher: ReturnType<typeof postgres>;

    beforeAll(async () => {
      admin = adminClient();
      watcher = adminClient();
      await applyMigrations(admin);
      await seedPgrBase(admin);
    });
    afterAll(async () => {
      await watcher?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });

    /**
     * Espera (prazo curto) até `n` sessões do `app_runtime` estarem na fila da chave advisory
     * `key` (64 bits = `classid` alto + `objid` baixo em `pg_locks`).
     */
    async function waitForAdvisoryWaiters(key: string, n: number): Promise<void> {
      const deadline = Date.now() + WAIT_DEADLINE_MS;
      for (;;) {
        const [row] = await watcher<{ waiting: number }[]>`
        with k as (select hashtextextended(${key}, 0) as v)
        select count(*)::int as waiting
        from pg_locks l
        join pg_stat_activity a on a.pid = l.pid
        cross join k
        where l.locktype = 'advisory' and not l.granted
          and l.database = (select oid from pg_database where datname = current_database())
          and a.usename = 'app_runtime'
          and l.classid::bigint = (k.v >> 32) & 4294967295
          and l.objid::bigint = k.v & 4294967295`;
        if (row.waiting >= n) return;
        if (Date.now() > deadline)
          throw new Error(
            `em ${WAIT_DEADLINE_MS} ms, só ${row.waiting} de ${n} criações esperaram a chave ` +
              `advisory "${key}": o repositório não serializa a numeração por essa chave.`,
          );
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    it.each(ENTITIES.map((e) => [e.table, e] as const))(
      "%s: duas criações simultâneas ganham números consecutivos (sem DUPLICATE)",
      async (_table, entity) => {
        const maxNumber = async () => {
          const [row] = await admin.unsafe(
            `select coalesce(max(number), 0)::int as max from public.${entity.table}
           where org_id = $1`,
            [ORG],
          );
          return row.max as number;
        };
        const before = await maxNumber();
        const key = `${entity.table}-number:${ORG}`;
        const a = isolated(entity.load);
        const b = isolated(entity.load);
        let results: Promise<PromiseSettledResult<unknown>[]> | null = null;
        try {
          // A transação do admin segura a chave; ao terminar (ok ou erro), a chave é solta.
          await admin.begin(async (tx) => {
            const [{ pid }] = await tx<{ pid: number }[]>`
              select pg_backend_pid() as pid, pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
            results = Promise.allSettled([a.create(), b.create()]);
            await waitForAdvisoryWaiters(key, 2);
            // A sessão que segura a chave não trava tabela nenhuma (não enfileira o TRUNCATE
            // das outras suítes): só o advisory e o próprio id de transação.
            const held = await watcher<{ locktype: string }[]>`
              select distinct locktype from pg_locks where pid = ${pid}`;
            expect(held.map((h) => h.locktype).sort()).toEqual([
              "advisory",
              "virtualxid",
            ]);
          });
          const settled = await results!;
          const failures = settled
            .filter((r): r is PromiseRejectedResult => r.status === "rejected")
            .map((r) => {
              // 23505 (UNIQUE(org_id, number)) vem no `cause` do erro do drizzle.
              const reason = r.reason as { code?: string; cause?: { code?: string } };
              return reason?.cause?.code ?? reason?.code ?? String(r.reason);
            });
          expect(failures).toEqual([]);
          // Dois números novos e consecutivos (UNIQUE(org_id, number) garante que não repetem).
          expect(await maxNumber()).toBe(before + 2);
        } finally {
          // Nada pendurado: as criações já foram liberadas (a transação do admin terminou).
          if (results) await results;
          await a.close();
          await b.close();
        }
      },
    );
  },
);
