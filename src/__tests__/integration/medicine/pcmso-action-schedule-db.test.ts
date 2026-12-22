/**
 * Cronograma anual de ações do PCMSO (NOB-110, F5a), SQL direto como `app_runtime` contra Postgres
 * efêmero: ciclo com mês inicial ≠ janeiro, sobreposição e mesmo mês, programação original imutável
 * depois da aprovação, histórico de reprogramação (A→B→C, anulação da última), eventos e metas sem
 * UPDATE/DELETE, autor forjado, perfil cliente, exclusão fora de rascunho, meta depois da
 * aprovação, ciclo encerrado, segunda anulação, realização manual em fonte automática, isolamento
 * entre tenants, Medicina desligada e reprogramações simultâneas. Dados fictícios.
 */
import type postgres from "postgres";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const CYCLE = "aaaaaaaa-0000-4000-8000-00000000c101";
const ACTION = "aaaaaaaa-0000-4000-8000-00000000a101";
const EXAMS = "aaaaaaaa-0000-4000-8000-00000000a102";
const AUTO = "aaaaaaaa-0000-4000-8000-00000000a103";
const SHA = "b".repeat(64);
const FIVE_W = `'O quê (EXEMPLO)','Quem','Como','Onde','Por quê'`;

(enabled ? describe : describe.skip)(
  "cronograma anual do PCMSO: SQL direto (F5a)",
  () => {
    let admin: ReturnType<typeof postgres>;
    let runtime: ReturnType<typeof postgres>;
    let runtime2: ReturnType<typeof postgres>;

    beforeAll(async () => {
      admin = adminClient();
      await admin`set client_min_messages = warning`;
      await applyMigrations(admin);
      const pg = (await import("postgres")).default;
      runtime = pg(process.env.INTEGRATION_APP_RUNTIME_URL!, { max: 1, prepare: false });
      runtime2 = pg(process.env.INTEGRATION_APP_RUNTIME_URL!, { max: 1, prepare: false });
    });
    afterAll(async () => {
      await runtime?.end({ timeout: 5 });
      await runtime2?.end({ timeout: 5 });
      await admin?.end({ timeout: 5 });
    });
    beforeEach(async () => {
      await seedPgrBase(admin);
      await admin`insert into users (id,email) values ('staff','s@example.test'),('client','c@example.test'),('owner-b','ob@example.test')`;
      await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','staff','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
    });

    const as = <T>(
      actor: string,
      fn: (tx: postgres.TransactionSql) => Promise<T>,
      org = "org_a",
      db: ReturnType<typeof postgres> = runtime,
    ) =>
      db.begin(async (tx) => {
        await tx`select set_config('app.current_org', ${org}, true), set_config('app.current_actor', ${actor}, true)`;
        return fn(tx);
      }) as Promise<T>;
    const state = async (promise: Promise<unknown>) => {
      try {
        await promise;
        return "ok";
      } catch (error) {
        return (error as { code?: string }).code ?? "error";
      }
    };

    const insertCycle = (tx: postgres.TransactionSql, start: string, id = CYCLE) =>
      tx.unsafe(
        `insert into pcmso_action_cycles (id, org_id, company_id, start_month, end_month, created_by, updated_by)
       values ('${id}','org_a','${I.companyA}','${start}', ('${start}'::date + interval '11 months')::date, 'staff','staff')`,
      );
    const insertAction = (
      tx: postgres.TransactionSql,
      id: string,
      {
        source = "manual",
        category = "educational",
        months = "{2027-05-01}",
        exam = "null, null",
      } = {},
    ) =>
      tx.unsafe(
        `insert into pcmso_schedule_actions (id, org_id, company_id, cycle_id, item_number, category, source_kind, exam_type, exam_scope, what, who, how, "where", why, planned_months, created_by, updated_by)
       values ('${id}','org_a','${I.companyA}','${CYCLE}', (select coalesce(max(item_number),0)+1 from pcmso_schedule_actions where cycle_id = '${CYCLE}'), '${category}','${source}', ${exam}, ${FIVE_W}, '${months}', 'staff','staff')`,
      );
    const baseline = (tx: postgres.TransactionSql) =>
      tx.unsafe(
        `insert into pcmso_schedule_events (org_id, company_id, cycle_id, kind, snapshot, recorded_by)
         values ('org_a','${I.companyA}','${CYCLE}','baselined','{"exemplo":true}','staff');
       update pcmso_action_cycles set status='baselined', baselined_at=now(), baselined_by='staff', baseline_sha256='${SHA}', updated_by='staff' where id='${CYCLE}';`,
      );
    const event = (
      tx: postgres.TransactionSql,
      fields: Record<string, string | null>,
      actor = "staff",
    ) => {
      const cols = Object.keys(fields);
      const vals = cols.map((k) => (fields[k] === null ? "null" : `'${fields[k]}'`));
      return tx.unsafe(
        `insert into pcmso_schedule_events (org_id, company_id, cycle_id, recorded_by, ${cols.join(",")})
       values ('org_a','${I.companyA}','${CYCLE}','${actor}', ${vals.join(",")}) returning id`,
      );
    };
    const reschedule = (tx: postgres.TransactionSql, from: string, to: string) =>
      event(tx, {
        action_id: ACTION,
        kind: "rescheduled",
        slot_month: "2027-05-01",
        from_month: from,
        to_month: to,
        reason: "Motivo da reprogramação (EXEMPLO)",
      });

    async function approvedCycle() {
      await as("staff", async (tx) => {
        await insertCycle(tx, "2027-03-01");
        await insertAction(tx, ACTION);
        await insertAction(tx, EXAMS, {
          source: "nominal_exams",
          category: "occupational_exams",
          months: "{}",
          exam: "'periodic','clinical'",
        });
        await insertAction(tx, AUTO, {
          source: "pcmso_signature",
          category: "pcmso_review",
          months: "{2027-06-01}",
        });
        await tx.unsafe(
          `insert into pcmso_schedule_exam_targets (org_id, company_id, cycle_id, action_id, employee_id, exam_type, procedure_code, due_month, basis, basis_date, created_by)
         values ('org_a','${I.companyA}','${CYCLE}','${EXAMS}','${I.employeeA}','periodic','0295','2027-02-01','last_exam','2026-02-10','staff')`,
        );
        await baseline(tx);
      });
    }

    it("ciclo de março: 12 meses; sobreposição → 23514; mesmo mês → 23505", async () => {
      await as("staff", (tx) => insertCycle(tx, "2027-03-01"));
      const [row] =
        await admin`select end_month::text from pcmso_action_cycles where id = ${CYCLE}`;
      expect(row.end_month).toBe("2028-02-01");
      expect(
        await state(
          as("staff", (tx) =>
            insertCycle(tx, "2027-08-01", "aaaaaaaa-0000-4000-8000-00000000c102"),
          ),
        ),
      ).toBe("23514");
      expect(
        await state(
          as("staff", (tx) =>
            insertCycle(tx, "2027-03-01", "aaaaaaaa-0000-4000-8000-00000000c103"),
          ),
        ),
      ).toBe("23505");
      expect(
        await state(
          as("staff", (tx) =>
            insertCycle(tx, "2028-03-01", "aaaaaaaa-0000-4000-8000-00000000c104"),
          ),
        ),
      ).toBe("ok");
      expect(
        await state(
          as("staff", (tx) =>
            tx.unsafe(`insert into pcmso_action_cycles (org_id, company_id, start_month, end_month, created_by, updated_by)
            values ('org_a','${I.companyA}','2029-03-15','2030-02-15','staff','staff')`),
          ),
        ),
      ).toBe("23514");
    });

    it("programação original imutável e histórico de reprogramação A→B→C com anulação", async () => {
      await approvedCycle();
      expect(
        await state(
          as("staff", (tx) =>
            tx.unsafe(
              `update pcmso_schedule_actions set planned_months='{2027-06-01}', updated_by='staff' where id='${ACTION}'`,
            ),
          ),
        ),
      ).toBe("23514");
      await as("staff", (tx) => reschedule(tx, "2027-05-01", "2027-06-01"));
      expect(
        await state(as("staff", (tx) => reschedule(tx, "2027-05-01", "2027-07-01"))),
      ).toBe("23514");
      const [last] = (await as("staff", (tx) =>
        reschedule(tx, "2027-06-01", "2027-07-01"),
      )) as unknown as {
        id: string;
      }[];
      const [first] =
        await admin`select id from pcmso_schedule_events where kind='rescheduled' and to_month='2027-06-01'`;
      expect(
        await state(
          as("staff", (tx) =>
            event(tx, {
              action_id: ACTION,
              kind: "voided",
              voids_id: first.id,
              reason: "Só a última pode ser anulada (EXEMPLO)",
            }),
          ),
        ),
      ).toBe("23514");
      await as("staff", (tx) =>
        event(tx, {
          action_id: ACTION,
          kind: "voided",
          voids_id: last.id,
          reason: "Registro feito por engano (EXEMPLO)",
        }),
      );
      expect(
        await state(
          as("staff", (tx) =>
            event(tx, {
              action_id: ACTION,
              kind: "voided",
              voids_id: last.id,
              reason: "Segunda anulação (EXEMPLO)",
            }),
          ),
        ),
      ).toBe("23505");
      // Depois da anulação, o mês atual volta a junho.
      expect(
        await state(as("staff", (tx) => reschedule(tx, "2027-06-01", "2027-08-01"))),
      ).toBe("ok");
      const [action] =
        await admin`select planned_months::text from pcmso_schedule_actions where id = ${ACTION}`;
      expect(action.planned_months).toBe("{2027-05-01}");
      expect(
        await state(as("staff", (tx) => reschedule(tx, "2027-08-01", "2028-03-01"))),
      ).toBe("23514");
    });

    it("eventos e metas sem UPDATE/DELETE; autor forjado e cliente → 42501", async () => {
      await approvedCycle();
      await as("staff", (tx) =>
        event(tx, {
          action_id: ACTION,
          kind: "note",
          reason: "Nota de acompanhamento (EXEMPLO)",
        }),
      );
      for (const sql of [
        `update pcmso_schedule_events set reason = 'alterado' where org_id='org_a'`,
        `delete from pcmso_schedule_events where org_id='org_a'`,
        `update pcmso_schedule_exam_targets set due_month='2027-05-01' where org_id='org_a'`,
        `delete from pcmso_schedule_exam_targets where org_id='org_a'`,
      ])
        expect(await state(as("staff", (tx) => tx.unsafe(sql)))).toBe("42501");
      expect(
        await state(
          as("staff", (tx) =>
            event(
              tx,
              { action_id: ACTION, kind: "note", reason: "Autor forjado (EXEMPLO)" },
              "outro",
            ),
          ),
        ),
      ).toBe("42501");
      expect(
        await state(
          as("client", (tx) =>
            event(
              tx,
              { action_id: ACTION, kind: "note", reason: "Cliente tentando (EXEMPLO)" },
              "client",
            ),
          ),
        ),
      ).toBe("42501");
      expect(
        await state(
          as("client", (tx) =>
            insertCycle(tx, "2030-03-01", "aaaaaaaa-0000-4000-8000-00000000c105"),
          ),
        ),
      ).toBe("42501");
    });

    it("fora do rascunho: ação não sai (0 linhas), meta nova → 23514, realização manual em fonte automática → 23514", async () => {
      await approvedCycle();
      const deleted = await as("staff", (tx) =>
        tx.unsafe(`delete from pcmso_schedule_actions where id='${ACTION}' returning id`),
      );
      expect(deleted).toHaveLength(0);
      expect(
        await state(
          as("staff", (tx) =>
            tx.unsafe(
              `insert into pcmso_schedule_exam_targets (org_id, company_id, cycle_id, action_id, employee_id, exam_type, procedure_code, due_month, basis, basis_date, created_by)
             values ('org_a','${I.companyA}','${CYCLE}','${EXAMS}','${I.employeeA}','periodic','0295','2027-08-01','last_exam','2026-08-10','staff')`,
            ),
          ),
        ),
      ).toBe("23514");
      expect(
        await state(
          as("staff", (tx) =>
            event(tx, {
              action_id: AUTO,
              kind: "performed",
              slot_month: "2027-06-01",
              performed_on: "2026-01-02",
              evidence_reference: "Ata EXEMPLO",
            }),
          ),
        ),
      ).toBe("23514");
      expect(
        await state(
          as("staff", (tx) =>
            event(tx, {
              action_id: ACTION,
              kind: "performed",
              slot_month: "2027-05-01",
              performed_on: "2099-01-02",
              evidence_reference: "Ata EXEMPLO",
            }),
          ),
        ),
      ).toBe("23514");
      const [carried] = await admin`select carried_over from pcmso_schedule_exam_targets`;
      expect(carried.carried_over).toBe(true);
    });

    it("ciclo encerrado aceita só nota e anulação", async () => {
      await approvedCycle();
      await as("staff", (tx) =>
        tx.unsafe(
          `insert into pcmso_schedule_events (org_id, company_id, cycle_id, kind, recorded_by) values ('org_a','${I.companyA}','${CYCLE}','closed','staff');
         update pcmso_action_cycles set status='closed', closed_at=now(), closed_by='staff', updated_by='staff' where id='${CYCLE}';`,
        ),
      );
      expect(
        await state(as("staff", (tx) => reschedule(tx, "2027-05-01", "2027-06-01"))),
      ).toBe("23514");
      expect(
        await state(
          as("staff", (tx) =>
            event(tx, {
              action_id: ACTION,
              kind: "note",
              reason: "Nota depois do encerramento (EXEMPLO)",
            }),
          ),
        ),
      ).toBe("ok");
      const updated = await as("staff", (tx) =>
        tx.unsafe(
          `update pcmso_action_cycles set note='x', updated_by='staff' where id='${CYCLE}' returning id`,
        ),
      );
      expect(updated).toHaveLength(0);
    });

    it("isolamento: outro tenant não vê nem grava; Medicina desligada esconde", async () => {
      await approvedCycle();
      for (const table of [
        "pcmso_action_cycles",
        "pcmso_schedule_actions",
        "pcmso_schedule_events",
        "pcmso_schedule_exam_targets",
      ]) {
        const rows = await as(
          "owner-b",
          (tx) => tx.unsafe(`select id from ${table}`),
          "org_b",
        );
        expect(rows).toHaveLength(0);
      }
      expect(
        await state(
          as(
            "owner-b",
            (tx) =>
              tx.unsafe(
                `insert into pcmso_schedule_events (org_id, company_id, cycle_id, action_id, kind, reason, recorded_by)
               values ('org_a','${I.companyA}','${CYCLE}','${ACTION}','note','Invasão (EXEMPLO)','owner-b')`,
              ),
            "org_b",
          ),
        ),
      ).toBe("42501");
      await admin`update company_modules set enabled = false where org_id='org_a' and company_id=${I.companyA} and module='medicine'`;
      const hidden = await as("staff", (tx) =>
        tx.unsafe(`select id from pcmso_schedule_actions`),
      );
      expect(hidden).toHaveLength(0);
    });

    it("excluir a empresa leva o cronograma junto (as FKs internas não travam a cascata)", async () => {
      await approvedCycle();
      await as("staff", (tx) => reschedule(tx, "2027-05-01", "2027-06-01"));
      await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
      await admin`delete from ges where company_id = ${I.companyA}`;
      await admin`delete from companies where id = ${I.companyA}`;
      const [left] = await admin`select
      (select count(*) from pcmso_action_cycles)::int as cycles,
      (select count(*) from pcmso_schedule_events)::int as events,
      (select count(*) from pcmso_schedule_exam_targets)::int as targets`;
      expect(left).toEqual({ cycles: 0, events: 0, targets: 0 });
    });

    it("duas reprogramações simultâneas do mesmo mês: uma falha (23514)", async () => {
      await approvedCycle();
      const results = await Promise.all([
        state(
          as("staff", async (tx) => {
            await reschedule(tx, "2027-05-01", "2027-06-01");
            await tx`select pg_sleep(0.3)`;
          }),
        ),
        state(
          (async () => {
            await new Promise((r) => setTimeout(r, 100));
            return as(
              "staff",
              (tx) => reschedule(tx, "2027-05-01", "2027-07-01"),
              "org_a",
              runtime2,
            );
          })(),
        ),
      ]);
      expect(results.sort()).toEqual(["23514", "ok"]);
    });
  },
);
