/**
 * Follow-up da M4: as funções `org*Tx` da Medicina tiram os estados terminais na própria
 * consulta, e o sino, a página `/pending-items` (provedores) e os grupos legados da REST contam o
 * mesmo número. Por fonte, um item terminal ao lado de um pendente não conta; quando o pendente
 * vira terminal, as três leituras zeram juntas (o sino não acende por candidato que não é mais
 * pendente). Estados terminais semeados direto no banco (owner, gatilhos de guarda desligados só
 * na transação do fixture). Dados fictícios.
 *
 * Revisão F11R (P3): casos que dependem do SQL novo — com tudo terminal o sino não carrega a fonte
 * (a função `org*Tx` não roda: contado pela opção `debug` do postgres-js), a custódia volta a
 * pender pelo ÚLTIMO evento, as comparações do sistema e a exigência do médico depois da dispensa,
 * e o desempate de duas avaliações no mesmo milissegundo (SQL e domínio pela mesma ordem).
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

const mockQueries = { text: [] as string[] };
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  const real = actual.default ?? actual;
  const wrapped = (url: string, options: Record<string, unknown> = {}) =>
    real(url, {
      ...options,
      debug: (_connection: number, query: string) => {
        mockQueries.text.push(query);
      },
    });
  Object.assign(wrapped, real);
  return { __esModule: true, default: wrapped };
});

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import { listEmployeeAssignmentChanges } from "@/shared/db/repositories/employee-assignment-changes";
import { runAsActor } from "@/shared/db/session-actor";
import { getNotificationsBadge } from "@/shared/server/platform/notifications-core";
import {
  getPendingItems,
  getPendingOverview,
} from "@/shared/server/platform/pending-items-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const OWNER: TenantContext = {
  userId: X.owner,
  tenantId: "org_a",
  role: "owner",
  plan: "pro",
};
const DOCTOR = "11111111-1111-1111-1111-1111111111d1";
const ASSIGNMENT_1 = "11111111-1111-1111-1111-1111111111d2";
const ASSIGNMENT_2 = "11111111-1111-1111-1111-1111111111d3";
const COMM_DONE = "11111111-1111-1111-1111-1111111111d4";
const COMM_OPEN = "11111111-1111-1111-1111-1111111111d5";
const CAT_DONE = "11111111-1111-1111-1111-1111111111d6";
const CAT_OPEN = "11111111-1111-1111-1111-1111111111d7";
const TERM_DONE = "11111111-1111-1111-1111-1111111111d8";
const TERM_OPEN = "11111111-1111-1111-1111-1111111111d9";
const REQ_OPEN = "11111111-1111-1111-1111-1111111111da";
const REQ_DONE = "11111111-1111-1111-1111-1111111111dd";
const CHANGE_DONE = "11111111-1111-1111-1111-1111111111db";
const CHANGE_OPEN = "11111111-1111-1111-1111-1111111111dc";
const JUSTIFICATION = "Justificativa ficticia do medico coordenador para a dispensa.";
const COMM_CLOSED = "11111111-1111-1111-1111-1111111111de";
const CHANGE_UNCHANGED = "11111111-1111-1111-1111-1111111111e1";
const CHANGE_COMPANY = "11111111-1111-1111-1111-1111111111e2";
const CHANGE_UNKNOWN = "11111111-1111-1111-1111-1111111111e3";
const CHANGE_REQUIRED = "11111111-1111-1111-1111-1111111111e4";
const CHANGE_TIE_MS = "11111111-1111-1111-1111-1111111111e5";
const CHANGE_TIE_SAME = "11111111-1111-1111-1111-1111111111e6";
// Desempate por id: o maior vence quando o horário é idêntico.
const ASSESS_LOW = "11111111-1111-1111-1111-1111111111f1";
const ASSESS_HIGH = "11111111-1111-1111-1111-1111111111f2";

/** Fonte → [chave do provedor, total do grupo legado]. */
const SOURCES = {
  communication: ["medical_communications_open", "medicalCommunicationsOpenTotal"],
  cat: ["cat_notices_pending", "catNoticesPendingTotal"],
  custody: ["custody_transfers_pending", "custodyTransfersPendingTotal"],
  immunization: ["immunization_pending", "immunizationPendingTotal"],
  riskChange: ["risk_change_exams_pending", "riskChangeExamsPendingTotal"],
} as const;
type Source = keyof typeof SOURCES;

/** Tabela que só a função `org*Tx` da fonte lê depois do comando único do sino. */
const SOURCE_TABLE: Record<Source, RegExp> = {
  communication: /\bmedical_pgr_communications\b/,
  cat: /\bmedical_cat_notices\b/,
  custody: /\bmedical_record_custody_transfers\b/,
  immunization: /\boccupational_immunization_requirements\b/,
  riskChange: /\bemployee_assignment_changes\b/,
};

/** Sino do owner: chave acesa e quantas consultas da fonte rodaram além do comando único. */
async function bellLoads(source: Source) {
  mockQueries.text = [];
  const badge = await runAsActor(OWNER.userId, () => getNotificationsBadge(OWNER));
  const data = mockQueries.text.filter(
    (q) => !/^\s*(begin|commit|rollback|savepoint|release|select set_config)/i.test(q),
  );
  return {
    bell: badge.keys.includes(SOURCES[source][0]),
    loads: data.slice(1).filter((q) => SOURCE_TABLE[source].test(q)).length,
  };
}

/** As três leituras de uma fonte, como o usuário as vê. */
async function readAll(source: Source) {
  const [key, legacyKey] = SOURCES[source];
  const page = await runAsActor(OWNER.userId, () => getPendingOverview(OWNER));
  const legacy = await runAsActor(OWNER.userId, () => getPendingItems(OWNER));
  const badge = await runAsActor(OWNER.userId, () => getNotificationsBadge(OWNER));
  const provider = page.providers.find((p) => p.key === key);
  return {
    page: provider?.status === "ok" ? provider.count : null,
    legacy: (legacy as unknown as Record<string, number>)[legacyKey],
    bell: badge.keys.includes(key),
  };
}

(shouldRun ? describe : describe.skip)(
  "Pendências da Medicina — terminais fora na própria consulta (follow-up M4)",
  () => {
    let admin: ReturnType<typeof postgres>;

    /** Fixture com os gatilhos de guarda desligados só nesta transação (estado já terminal). */
    const seedTerminal = (tables: string[], statement: string) =>
      admin.begin(async (tx) => {
        for (const t of tables)
          await tx.unsafe(`alter table public.${t} disable trigger user`);
        await tx.unsafe(statement);
        for (const t of tables)
          await tx.unsafe(`alter table public.${t} enable trigger user`);
      });

    beforeAll(async () => {
      admin = adminClient();
      await applyMigrations(admin);
      await seedPgrBase(admin);
      await seedAccessScopeFixtures(admin);
      await admin`insert into medicos (id, org_id, name, crm, profession, status)
        values (${DOCTOR}, 'org_a', 'Dra. Ficticia Terminal', '93201', 'physician', 'active')`;
      await admin.unsafe(`
        insert into public.pcmso_coordinator_assignments
          (id, org_id, company_id, medico_id, starts_on, ends_on, end_reason, created_by) values
          ('${ASSIGNMENT_1}', 'org_a', '${I.companyA}', '${DOCTOR}', '2024-01-01', '2024-12-31',
           'Encerramento ficticio', '${X.owner}'),
          ('${ASSIGNMENT_2}', 'org_a', '${I.companyA}', '${DOCTOR}', '2025-01-01', '2025-12-31',
           'Encerramento ficticio', '${X.owner}');
        insert into public.medical_record_custody_transfers
          (id, org_id, company_id, from_assignment_id, transfer_on, inventory_counts,
           inventory_sha256, opened_by) values
          ('${TERM_DONE}', 'org_a', '${I.companyA}', '${ASSIGNMENT_1}', '2024-12-31',
           '{"employees":0,"exams":0}'::jsonb, '${"a".repeat(64)}', '${X.owner}'),
          ('${TERM_OPEN}', 'org_a', '${I.companyA}', '${ASSIGNMENT_2}', '2025-12-31',
           '{"employees":0,"exams":0}'::jsonb, '${"b".repeat(64)}', '${X.owner}');
        insert into public.medical_pgr_communications
          (id, org_id, company_id, basis, scope_kind, ges_id, scope_label, subject, description,
           destination, authored_by_medico_id, created_by) values
          ('${COMM_DONE}', 'org_a', '${I.companyA}', 'other', 'ges', '${I.gesA}', 'GES A',
           'Assunto encerrado', 'Descricao ficticia da comunicacao encerrada.', 'internal_pgr',
           '${DOCTOR}', 'medico'),
          ('${COMM_OPEN}', 'org_a', '${I.companyA}', 'other', 'ges', '${I.gesA}', 'GES A',
           'Assunto aberto', 'Descricao ficticia da comunicacao aberta.', 'internal_pgr',
           '${DOCTOR}', 'medico');
        insert into public.medical_cat_notices
          (id, org_id, company_id, employee_id, health_exam_id, nature, event_on,
           leave_recommended, social_security_referral_recommended, authored_by_medico_id,
           created_by) values
          ('${CAT_DONE}', 'org_a', '${I.companyA}', '${I.employeeA}', '${X.examA}',
           'work_accident', '2026-01-02', false, false, '${DOCTOR}', 'medico'),
          ('${CAT_OPEN}', 'org_a', '${I.companyA}', '${I.employeeA}', '${X.examA}',
           'work_accident', '2026-01-03', false, false, '${DOCTOR}', 'medico');
        insert into public.occupational_immunization_requirements
          (id, org_id, company_id, ges_id, vaccine_name, required_doses, basis_reference,
           created_by_medico_id, updated_by_medico_id, created_by, updated_by) values
          ('${REQ_DONE}', 'org_a', '${I.companyA}', '${I.gesA}', 'Vacina aposentada', 1,
           'Referencia ficticia do requisito', '${DOCTOR}', '${DOCTOR}', 'medico', 'medico'),
          ('${REQ_OPEN}', 'org_a', '${I.companyA}', '${I.gesA}', 'Vacina ficticia', 1,
           'Referencia ficticia do requisito', '${DOCTOR}', '${DOCTOR}', 'medico', 'medico');
      `);
      // Terminais: comunicação cancelada, CAT cancelada, termo aceito após "não recebido",
      // requisito de imunização aposentado, mudança dispensada.
      await seedTerminal(
        [
          "medical_pgr_communication_events",
          "medical_cat_notice_events",
          "medical_record_custody_transfer_events",
          "occupational_immunization_requirements",
          "employee_assignment_changes",
          "assignment_change_risk_assessments",
        ],
        `
        update public.occupational_immunization_requirements
          set status = 'retired', retired_at = now() where id = '${REQ_DONE}';
        insert into public.medical_pgr_communication_events
          (org_id, company_id, communication_id, kind, actor_user_id)
          values ('org_a', '${I.companyA}', '${COMM_DONE}', 'cancelled', 'medico');
        insert into public.medical_cat_notice_events
          (org_id, company_id, notice_id, kind, actor_user_id)
          values ('org_a', '${I.companyA}', '${CAT_DONE}', 'cancelled', '${X.owner}');
        -- "Não recebido" e depois aceito: o último evento decide (aceito é terminal), mesmo
        -- com um evento "pendente" antes.
        insert into public.medical_record_custody_transfer_events
          (org_id, company_id, transfer_id, kind, note, medico_id, actor_user_id, recorded_at)
          values
          ('org_a', '${I.companyA}', '${TERM_DONE}', 'not_received',
           'Faltam as fichas ficticias de papel.', '${DOCTOR}', 'medico', now() - interval '2 days'),
          ('org_a', '${I.companyA}', '${TERM_DONE}', 'accepted', null, '${DOCTOR}', 'medico',
           now() - interval '1 day');
        insert into public.employee_assignment_changes
          (id, org_id, company_id, employee_id, previous_company_id, previous_ges_id,
           new_ges_id, previous_job_role_id, new_job_role_id, effective_on, recorded_by) values
          ('${CHANGE_DONE}', 'org_a', '${I.companyA}', '${I.employeeA}', '${I.companyA}',
           '${I.gesA}', '${I.gesA}', '${I.jobRoleA}', null, current_date + 30, '${X.owner}'),
          ('${CHANGE_OPEN}', 'org_a', '${X.companyA2}', '${X.employeeA2}', '${X.companyA2}',
           '${X.gesA2}', '${X.gesA2}', '${X.jobRoleA2}', null, current_date + 30, '${X.owner}');
        insert into public.assignment_change_risk_assessments
          (org_id, company_id, change_id, kind, outcome, justification, medico_id, actor_user_id)
          values ('org_a', '${I.companyA}', '${CHANGE_DONE}', 'medical_waiver', 'changed',
                  '${JUSTIFICATION}', '${DOCTOR}', '${X.owner}');
      `,
      );
    });
    afterAll(async () => {
      await admin?.end({ timeout: 5 });
    });

    it.each(Object.keys(SOURCES) as Source[])(
      "%s: o terminal não conta; sino, página e grupo legado dão 1",
      async (source) => {
        expect(await readAll(source)).toEqual({ page: 1, legacy: 1, bell: true });
      },
    );

    it("o pendente vira terminal: as três leituras zeram juntas (o sino não acende)", async () => {
      await seedTerminal(
        [
          "medical_pgr_communication_events",
          "medical_cat_notice_events",
          "medical_record_custody_transfer_events",
          "assignment_change_risk_assessments",
          "occupational_immunization_requirements",
        ],
        `
        insert into public.medical_pgr_communication_events
          (org_id, company_id, communication_id, kind, actor_user_id)
          values ('org_a', '${I.companyA}', '${COMM_OPEN}', 'cancelled', 'medico');
        insert into public.medical_cat_notice_events
          (org_id, company_id, notice_id, kind, note, actor_user_id)
          values ('org_a', '${I.companyA}', '${CAT_OPEN}', 'not_issued',
                  'CAT nao emitida: decisao ficticia registrada.', '${X.owner}');
        insert into public.medical_record_custody_transfer_events
          (org_id, company_id, transfer_id, kind, note, actor_user_id)
          values ('org_a', '${I.companyA}', '${TERM_OPEN}', 'custody_by_organization',
                  'Guarda ficticia assumida pela organizacao.', '${X.owner}');
        insert into public.assignment_change_risk_assessments
          (org_id, company_id, change_id, kind, outcome, justification, medico_id, actor_user_id)
          values ('org_a', '${X.companyA2}', '${CHANGE_OPEN}', 'medical_waiver', 'changed',
                  '${JUSTIFICATION}', '${DOCTOR}', '${X.owner}');
        update public.occupational_immunization_requirements
          set status = 'retired', retired_at = now() where id = '${REQ_OPEN}';
      `,
      );
      for (const source of Object.keys(SOURCES) as Source[])
        expect({ source, ...(await readAll(source)) }).toEqual({
          source,
          page: 0,
          legacy: 0,
          bell: false,
        });
    });

    it("tudo terminal: o sino não roda a função de nenhuma fonte (só o comando único)", async () => {
      for (const source of Object.keys(SOURCES) as Source[])
        expect({ source, ...(await bellLoads(source)) }).toEqual({
          source,
          bell: false,
          loads: 0,
        });
    });

    it("comunicação encerrada (`closed`) não conta nem acende o sino", async () => {
      await admin.unsafe(`
        insert into public.medical_pgr_communications
          (id, org_id, company_id, basis, scope_kind, ges_id, scope_label, subject, description,
           destination, authored_by_medico_id, created_by) values
          ('${COMM_CLOSED}', 'org_a', '${I.companyA}', 'other', 'ges', '${I.gesA}', 'GES A',
           'Assunto encerrado', 'Descricao ficticia da comunicacao encerrada.', 'internal_pgr',
           '${DOCTOR}', 'medico')`);
      await seedTerminal(
        ["medical_pgr_communication_events"],
        `insert into public.medical_pgr_communication_events
          (org_id, company_id, communication_id, kind, actor_user_id)
          values ('org_a', '${I.companyA}', '${COMM_CLOSED}', 'closed', 'medico')`,
      );
      expect(await readAll("communication")).toEqual({ page: 0, legacy: 0, bell: false });
      expect(await bellLoads("communication")).toEqual({ bell: false, loads: 0 });
    });

    it("custódia pela organização e depois sucessor designado: volta a pender (último evento)", async () => {
      await seedTerminal(
        ["medical_record_custody_transfer_events"],
        `insert into public.medical_record_custody_transfer_events
          (org_id, company_id, transfer_id, kind, successor_assignment_id, actor_user_id,
           recorded_at)
          values ('org_a', '${I.companyA}', '${TERM_OPEN}', 'successor_designated',
                  '${ASSIGNMENT_1}', '${X.owner}', now() + interval '1 minute')`,
      );
      expect(await readAll("custody")).toEqual({ page: 1, legacy: 1, bell: true });
      // Exato: o sino acende só pelo comando único, sem a função da custódia.
      expect(await bellLoads("custody")).toEqual({ bell: true, loads: 0 });
      // Aceito pelo sucessor: terminal de novo.
      await seedTerminal(
        ["medical_record_custody_transfer_events"],
        `insert into public.medical_record_custody_transfer_events
          (org_id, company_id, transfer_id, kind, medico_id, actor_user_id, recorded_at)
          values ('org_a', '${I.companyA}', '${TERM_OPEN}', 'accepted', '${DOCTOR}', 'medico',
                  now() + interval '2 minutes')`,
      );
      expect(await readAll("custody")).toEqual({ page: 0, legacy: 0, bell: false });
      expect(await bellLoads("custody")).toEqual({ bell: false, loads: 0 });
    });

    /** Mudança da A2 (fictícia) e as avaliações dela, com os gatilhos desligados. */
    const seedChange = (id: string, days: number, assessmentsSql: string) =>
      seedTerminal(
        ["employee_assignment_changes", "assignment_change_risk_assessments"],
        `
        insert into public.employee_assignment_changes
          (id, org_id, company_id, employee_id, previous_company_id, previous_ges_id,
           new_ges_id, previous_job_role_id, new_job_role_id, effective_on, recorded_by) values
          ('${id}', 'org_a', '${X.companyA2}', '${X.employeeA2}', '${X.companyA2}',
           '${X.gesA2}', '${X.gesA2}', '${X.jobRoleA2}', null, current_date + ${days},
           '${X.owner}');
        ${assessmentsSql}`,
      );
    const assessment = (
      changeId: string,
      kind: "system_comparison" | "medical_waiver" | "medical_required",
      outcome: string,
      at = "now()",
      id = "gen_random_uuid()",
    ) => {
      const medical = kind !== "system_comparison";
      return `insert into public.assignment_change_risk_assessments
        (id, org_id, company_id, change_id, kind, outcome, justification, medico_id,
         actor_user_id, recorded_at)
        values (${id === "gen_random_uuid()" ? id : `'${id}'`}, 'org_a', '${X.companyA2}',
          '${changeId}', '${kind}', '${outcome}',
          ${medical ? `'${JUSTIFICATION}'` : "null"}, ${medical ? `'${DOCTOR}'` : "null"},
          '${X.owner}', ${at});`;
    };
    /** Dispensa posterior a tudo: tira a mudança das pendências para o caso seguinte. */
    const waive = (changeId: string) =>
      seedTerminal(
        ["assignment_change_risk_assessments"],
        assessment(changeId, "medical_waiver", "changed", "now() + interval '1 hour'"),
      );

    it.each([
      ["unchanged", CHANGE_UNCHANGED, 40],
      ["company_change", CHANGE_COMPANY, 41],
    ])(
      "comparação do sistema `%s`: não exigido sai na consulta (sem candidato no sino)",
      async (outcome, changeId, days) => {
        await seedChange(
          changeId,
          days,
          assessment(changeId, "system_comparison", outcome),
        );
        expect(await readAll("riskChange")).toEqual({ page: 0, legacy: 0, bell: false });
        expect(await bellLoads("riskChange")).toEqual({ bell: false, loads: 0 });
      },
    );

    it("comparação do sistema `unknown`: segue a avaliar (pendente)", async () => {
      await seedChange(
        CHANGE_UNKNOWN,
        42,
        assessment(CHANGE_UNKNOWN, "system_comparison", "unknown"),
      );
      expect(await readAll("riskChange")).toEqual({ page: 1, legacy: 1, bell: true });
      await waive(CHANGE_UNKNOWN);
      expect(await readAll("riskChange")).toEqual({ page: 0, legacy: 0, bell: false });
    });

    it("dispensa e depois exigência do médico: a mais recente vale (pendente)", async () => {
      await seedChange(
        CHANGE_REQUIRED,
        43,
        assessment(
          CHANGE_REQUIRED,
          "medical_waiver",
          "changed",
          "now() - interval '1 day'",
        ) + assessment(CHANGE_REQUIRED, "medical_required", "changed"),
      );
      expect(await readAll("riskChange")).toEqual({ page: 1, legacy: 1, bell: true });
      await waive(CHANGE_REQUIRED);
      expect(await readAll("riskChange")).toEqual({ page: 0, legacy: 0, bell: false });
    });

    /** Situação da mudança na tela do trabalhador (só o domínio, sem o filtro do SQL). */
    async function employeeStatus(changeId: string) {
      const list = await runAsActor(OWNER.userId, () =>
        listEmployeeAssignmentChanges(OWNER, X.employeeA2, todayInSaoPaulo()),
      );
      return list.find((c) => c.id === changeId)?.riskChange?.status;
    }

    it("mesmo milissegundo, microssegundos diferentes: SQL e domínio escolhem a mesma avaliação", async () => {
      // Dispensa às .123400 gravada ANTES da exigência às .123100: em milissegundos empatam; a
      // dispensa é a mais recente pelos microssegundos. Antes, o domínio ficava com a ordem física
      // (a exigência, pendente) e o SQL com a dispensa (fora da lista): a tela e as pendências
      // divergiam.
      await seedChange(
        CHANGE_TIE_MS,
        44,
        assessment(
          CHANGE_TIE_MS,
          "medical_waiver",
          "changed",
          "'2026-06-01 10:00:00.123400+00'",
        ) +
          assessment(
            CHANGE_TIE_MS,
            "medical_required",
            "changed",
            "'2026-06-01 10:00:00.123100+00'",
          ),
      );
      expect(await employeeStatus(CHANGE_TIE_MS)).toBe("waived");
      expect(await readAll("riskChange")).toEqual({ page: 0, legacy: 0, bell: false });
    });

    it("mesmo instante exato: o maior id desempata, igual no SQL e no domínio", async () => {
      // Exigência com o id maior, gravada ANTES da dispensa: vence a exigência (pendente), qualquer
      // que seja a ordem física.
      await seedChange(
        CHANGE_TIE_SAME,
        45,
        assessment(
          CHANGE_TIE_SAME,
          "medical_required",
          "changed",
          "'2026-06-01 10:00:00.123456+00'",
          ASSESS_HIGH,
        ) +
          assessment(
            CHANGE_TIE_SAME,
            "medical_waiver",
            "changed",
            "'2026-06-01 10:00:00.123456+00'",
            ASSESS_LOW,
          ),
      );
      expect(await employeeStatus(CHANGE_TIE_SAME)).toBe("required");
      expect(await readAll("riskChange")).toEqual({ page: 1, legacy: 1, bell: true });
    });
  },
);
