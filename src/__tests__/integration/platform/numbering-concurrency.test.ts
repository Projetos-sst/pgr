/**
 * Revisão F13R (P1): numeração sequencial por escritório sob concorrência REAL. Os 5
 * repositórios que numeram no servidor (acidentes, OS, planos de inspeção, fatores
 * psicossociais, catálogo de treinamentos) "travavam" com `select id from orgs … for update`,
 * que sob `app_runtime` não trava nada (`orgs` tem RLS sem policy para esse papel: 0 linhas).
 * Duas criações simultâneas liam o mesmo máximo e a segunda caía em 23505 (DUPLICATE).
 *
 * Determinismo: cada criação roda no código real do repositório, cada uma na SUA conexão (o
 * módulo `db` é carregado duas vezes com `jest.isolateModules`; o pool de cada um tem max 1). Uma
 * terceira conexão (owner) segura um `LOCK TABLE … IN EXCLUSIVE MODE` na tabela numerada: a leitura
 * do máximo passa (ACCESS SHARE), o INSERT espera. Só soltamos o lock quando as DUAS criações estão
 * esperando um lock (`pg_stat_activity`). Sem trava real, ambas já leram o mesmo máximo → colisão.
 * Com o `pg_advisory_xact_lock`, a segunda espera o advisory ANTES de ler o máximo → sem colisão.
 * Dados fictícios.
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
      return () => repo.createAccident("org_a", values);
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
      return () => repo.createServiceOrder("org_a", values);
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
      return () => repo.createPlan("org_a", values);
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
      return () => repo.createPsychosocialRiskFactor("org_a", values);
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
        return repo.createTrainingCatalog("org_a", values);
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

    /** Espera até `n` sessões do `app_runtime` estarem bloqueadas esperando um lock. */
    async function waitForBlocked(n: number): Promise<void> {
      const deadline = Date.now() + 15_000;
      for (;;) {
        const [row] = await watcher<{ blocked: number }[]>`
        select count(*)::int as blocked from pg_stat_activity
        where datname = current_database() and usename = 'app_runtime'
          and wait_event_type = 'Lock'`;
        if (row.blocked >= n) return;
        if (Date.now() > deadline)
          throw new Error(`só ${row.blocked} de ${n} sessões bloqueadas`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    it.each(ENTITIES.map((e) => [e.table, e] as const))(
      "%s: duas criações simultâneas ganham números consecutivos (sem DUPLICATE)",
      async (_table, entity) => {
        const maxNumber = async () => {
          const [row] = await admin.unsafe(
            `select coalesce(max(number), 0)::int as max from public.${entity.table}
           where org_id = 'org_a'`,
          );
          return row.max as number;
        };
        const before = await maxNumber();
        const a = isolated(entity.load);
        const b = isolated(entity.load);
        try {
          let results!: Promise<PromiseSettledResult<unknown>[]>;
          await admin.begin(async (tx) => {
            await tx.unsafe(`lock table public.${entity.table} in exclusive mode`);
            results = Promise.allSettled([a.create(), b.create()]);
            await waitForBlocked(2);
          });
          const settled = await results;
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
          await a.close();
          await b.close();
        }
      },
    );
  },
);
