/**
 * Follow-up da M4: as funções `org*Tx` da Medicina tiram os estados terminais na própria
 * consulta, e o sino, a página `/pending-items` (provedores) e os grupos legados da REST contam o
 * mesmo número. Por fonte, um item terminal ao lado de um pendente não conta; quando o pendente
 * vira terminal, as três leituras zeram juntas (o sino não acende por candidato que não é mais
 * pendente). Estados terminais semeados direto no banco (owner, gatilhos de guarda desligados só
 * na transação do fixture). Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

import type { TenantContext } from "@/shared/auth/require-tenant-context";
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

/** Fonte → [chave do provedor, total do grupo legado]. */
const SOURCES = {
  communication: ["medical_communications_open", "medicalCommunicationsOpenTotal"],
  cat: ["cat_notices_pending", "catNoticesPendingTotal"],
  custody: ["custody_transfers_pending", "custodyTransfersPendingTotal"],
  immunization: ["immunization_pending", "immunizationPendingTotal"],
  riskChange: ["risk_change_exams_pending", "riskChangeExamsPendingTotal"],
} as const;
type Source = keyof typeof SOURCES;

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
  },
);
