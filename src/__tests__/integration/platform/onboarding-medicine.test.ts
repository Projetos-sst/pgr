/**
 * F8 · M1 — trilha da Medicina por empresa contra Postgres efêmero, pelo papel de runtime: o
 * progresso vem só de fatos persistidos da própria empresa; cadastro insuficiente não conclui;
 * quem age em cada etapa segue o gate real (o coordenador só com acesso clínico efetivo); a
 * dispensa do PCMSO só vale conferida; nenhum dado clínico ou id de conta no payload; uma
 * transação e consultas constantes. Dados fictícios.
 */
import { writeFileSync } from "node:fs";

import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

const mockQueries = { count: 0, begins: 0 };
jest.mock("postgres", () => {
  const actual = jest.requireActual("postgres");
  const real = actual.default ?? actual;
  const wrapped = (url: string, options: Record<string, unknown> = {}) =>
    real(url, {
      ...options,
      debug: (_connection: number, query: string) => {
        mockQueries.count += 1;
        if (/^\s*begin\b/i.test(query)) mockQueries.begins += 1;
      },
    });
  Object.assign(wrapped, real);
  return { __esModule: true, default: wrapped };
});

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { isActorCompanyCoordinator } from "@/shared/db/repositories/medico-user-links";
import { getPcmsoExemption } from "@/shared/server/medicine/pcmso-exemption-core";
import { runAsActor } from "@/shared/db/session-actor";
import type { TrailTrackView } from "@/shared/domains/platform/trail-tracks";
import {
  getCompanyTrail,
  type CompanyTrail,
} from "@/shared/server/platform/onboarding-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";
import { verifyIdentityForTest } from "../_helpers/professional-link";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const COMPANY = "66666666-6666-4666-8666-666666666601";
const EMPLOYEE = "66666666-6666-4666-8666-666666666602";
const DOCTOR = "66666666-6666-4666-8666-666666666603";
const SOURCE = "66666666-6666-4666-8666-666666666604";
const PLAN = "66666666-6666-4666-8666-666666666605";
/** Empresa só da dispensa: GR 1, um GES com risco de acidente validado (fixture determinística). */
const EXEMPT = "66666666-6666-4666-8666-666666666606";
const EXEMPT_SOURCE = "66666666-6666-4666-8666-666666666607";
const DOCTOR_NAME = "Dra. Coordenadora Fictícia M13";
const DOCTOR_CRM = "CRM-M13-0001";

function ctx(userId: string, role: string): TenantContext {
  return { userId, tenantId: "org_a", role, plan: "pro" };
}
const OWNER = ctx(X.owner, "owner");
/** Colaborador da Saúde: é a conta vinculada da médica coordenadora. */
const DOCTOR_ACCOUNT = ctx(X.healthOnly, "collaborator");
const SAFETY = ctx(X.scoped, "collaborator");

const trailAs = (c: TenantContext, companyId = COMPANY) =>
  runAsActor(c.userId, () => getCompanyTrail(c, companyId));

const medicine = (trail: CompanyTrail): TrailTrackView =>
  trail.tracks.find((track) => track.key === "medicine")!;
/** Etapas só do PCMSO (a dispensa as torna "não se aplica"); `med.analytical_report` já não se
 * aplica sem PCMSO assinado há 12 meses, e `med.action_schedule`/`med.criteria` são opcionais. */
const PCMSO_ONLY = [
  "med.coordinator",
  "med.coordinator_account",
  "med.coordinator_identity",
  "med.pcmso_texts",
  "med.exam_plan_draft",
  "med.exam_plan_approved",
  "med.pcmso_preview",
  "med.pcmso_signed",
];
const statusOf = (trail: CompanyTrail) =>
  Object.fromEntries(medicine(trail).steps.map((s) => [s.key, s.status]));
const stepOf = (trail: CompanyTrail, key: string) =>
  medicine(trail).steps.find((s) => s.key === key);

(shouldRun ? describe : describe.skip)("Trilha da Medicina por empresa (F8 · M1)", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into companies (id, org_id, cnpj, razao_social)
      values (${COMPANY}, 'org_a', '66777888000199', 'Medicina Trilha Fictícia Ltda')`;
    await admin`insert into company_modules (org_id, company_id, module, enabled)
      values ('org_a', ${COMPANY}, 'medicine', true)`;
    await admin`insert into employees (id, org_id, company_id, full_name, cpf)
      values (${EMPLOYEE}, 'org_a', ${COMPANY}, 'Funcionário Fictício M13', '66600000001')`;
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.healthOnly}, ${COMPANY}, null, 'health', ${X.owner}),
      ('org_a', ${X.scoped}, ${COMPANY}, null, 'safety', ${X.owner})`;
  });

  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  it("empresa com Medicina e sem nenhum fato: trilha inteira, só 'Habilitar' concluída", async () => {
    const trail = await trailAs(OWNER);
    expect(medicine(trail).state).toBe("active");
    const status = statusOf(trail);
    expect(status["med.enable"]).toBe("done");
    expect(status["med.risk_source"]).toBe("todo");
    expect(status["med.first_exam"]).toBe("todo");
    expect(status["med.pcmso_signed"]).toBe("blocked");
    expect(status["med.analytical_report"]).toBe("not_applicable");
    expect(medicine(trail).summary?.allDone).toBe(false);
  });

  it("colaborador só da Segurança: Medicina fora do acesso, sem etapas", async () => {
    const trail = await trailAs(SAFETY);
    expect(medicine(trail)).toMatchObject({ state: "restricted", steps: [] });
  });

  it("coordenador: designação, vínculo e acesso clínico seguem o gate real", async () => {
    await admin`insert into medicos (id, org_id, name, crm, registration_uf)
      values (${DOCTOR}, 'org_a', ${DOCTOR_NAME}, ${DOCTOR_CRM}, 'MA')`;
    await admin`insert into pcmso_coordinator_assignments
      (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${COMPANY}, ${DOCTOR}, current_date - 1, ${X.owner})`;
    let trail = await trailAs(OWNER);
    expect(statusOf(trail)["med.doctors"]).toBe("done");
    expect(statusOf(trail)["med.coordinator"]).toBe("done");
    expect(stepOf(trail, "med.coordinator_account")).toMatchObject({ status: "todo" });

    // Vínculo legado (sem convite) e identidade verificada, mas sem reconfirmação: o gate
    // recusa — a trilha não conclui a verificação nem dá à conta as etapas do coordenador.
    const [link] = await admin`insert into medico_user_links
      (org_id, medico_id, user_id, reason, linked_by)
      values ('org_a', ${DOCTOR}, ${X.healthOnly}, 'Vínculo legado fictício', ${X.owner})
      returning id`;
    await verifyIdentityForTest("org_a", DOCTOR, X.healthOnly);
    expect(await isActorCompanyCoordinator(DOCTOR_ACCOUNT, COMPANY)).toBe(false);
    trail = await trailAs(DOCTOR_ACCOUNT);
    expect(statusOf(trail)["med.coordinator_account"]).toBe("done");
    expect(stepOf(trail, "med.coordinator_identity")).toMatchObject({
      status: "waiting",
      waitingFor: "platform",
      cta: null,
    });

    // Reconfirmado pela própria conta: o gate aceita e a trilha concorda.
    await admin`insert into medico_link_reconfirmations (org_id, link_id, user_id, statement)
      values ('org_a', ${link!.id}, ${X.healthOnly}, 'Reconfirmação fictícia do vínculo.')`;
    expect(await isActorCompanyCoordinator(DOCTOR_ACCOUNT, COMPANY)).toBe(true);
    trail = await trailAs(DOCTOR_ACCOUNT);
    expect(statusOf(trail)["med.coordinator_identity"]).toBe("done");
  });

  it("fonte, riscos e plano: cadastro insuficiente não conclui; quem age é quem o gate aceita", async () => {
    await admin`insert into medical_risk_sources
      (id, org_id, company_id, kind, title, version, reference, fingerprint, registered_by)
      values (${SOURCE}, 'org_a', ${COMPANY}, 'external', 'PGR externo fictício', '1',
        'Referência fictícia', 'fp-m13', ${X.owner})`;
    await admin`insert into medical_risk_entries (org_id, company_id, source_id, content, status)
      values ('org_a', ${COMPANY}, ${SOURCE},
        '{"description":"Ruído fictício","exposureGroup":"GES Fictício"}'::jsonb, 'pending')`;
    let trail = await trailAs(OWNER);
    expect(statusOf(trail)["med.risk_source"]).toBe("done");
    // Sem autorizador indicado: o owner indica (CTA para a tela existente); validar fica
    // bloqueado pela indicação, nunca "aguardando" sem saída.
    expect(stepOf(trail, "med.risk_authorizer")).toMatchObject({
      status: "todo",
      actor: "owner",
      cta: { href: `/risk-authorizations/${COMPANY}` },
    });
    expect(stepOf(trail, "med.risks_validated")).toMatchObject({
      status: "blocked",
      blockedBy: ["med.risk_authorizer"],
    });
    // Indicado: o autorizador concede a autorização profissional; a equipe aguarda.
    await admin`insert into company_risk_authorizers
      (org_id, company_id, user_id, evidence, reason, recorded_by)
      values ('org_a', ${COMPANY}, ${X.owner}, 'Evidência fictícia', 'Indicação fictícia', ${X.owner})`;
    expect(stepOf(await trailAs(OWNER), "med.risk_authorizer")).toMatchObject({
      status: "waiting",
      waitingFor: "risk_authorizer",
    });
    await admin`insert into professional_risk_authorizations
      (org_id, company_id, user_id, active, identity, authorized_by, reason)
      values ('org_a', ${COMPANY}, ${X.owner}, true, '{"fullName":"Profissional Fictício"}'::jsonb,
        ${X.owner}, 'Autorização fictícia')`;
    trail = await trailAs(OWNER);
    expect(statusOf(trail)["med.risk_authorizer"]).toBe("done");
    // Só risco pendente: não conclui, e quem valida é o autorizador (sem botão para a equipe).
    expect(stepOf(trail, "med.risks_validated")).toMatchObject({
      status: "waiting",
      waitingFor: "risk_authorizer",
      cta: null,
    });

    await admin`update medical_risk_entries set status = 'validated',
        reviewed_by = 'prof-ficticio', reviewed_at = now()
      where source_id = ${SOURCE}`;
    await admin`insert into medical_exam_plans
      (id, org_id, company_id, version, based_on, rules_version, catalog_version, prepared_by)
      values (${PLAN}, 'org_a', ${COMPANY}, 1, '{}'::jsonb, 'v1', 'v1', ${X.owner})`;
    trail = await trailAs(OWNER);
    expect(statusOf(trail)["med.risks_validated"]).toBe("done");
    expect(statusOf(trail)["med.exam_plan_draft"]).toBe("done");
    // Rascunho não é plano aprovado: o owner aguarda o coordenador...
    expect(stepOf(trail, "med.exam_plan_approved")).toMatchObject({
      status: "waiting",
      waitingFor: "coordinator",
      cta: null,
    });
    expect(await isActorCompanyCoordinator(OWNER, COMPANY)).toBe(false);
    // ...e a conta da coordenadora (aceita pelo gate) tem a etapa com CTA.
    const doctor = await trailAs(DOCTOR_ACCOUNT);
    expect(stepOf(doctor, "med.exam_plan_approved")).toMatchObject({ status: "todo" });
    expect(stepOf(doctor, "med.exam_plan_approved")?.cta?.href).toBe(
      `/companies/${COMPANY}/exam-plan`,
    );
  });

  it("nenhuma etapa 'todo' do coordenador para quem o gate recusa", async () => {
    for (const viewer of [OWNER, DOCTOR_ACCOUNT]) {
      const trail = await trailAs(viewer);
      const gate = await isActorCompanyCoordinator(viewer, COMPANY);
      const coordinatorTodo = medicine(trail).steps.filter(
        (s) => s.actor === "coordinator" && s.status === "todo",
      );
      if (!gate) expect(coordinatorTodo).toEqual([]);
      // Atos do administrador nunca aparecem como 'todo' para o colaborador.
      if (viewer.role !== "owner")
        expect(
          medicine(trail).steps.filter((s) => s.actor === "owner" && s.status === "todo"),
        ).toEqual([]);
    }
  });

  it("exame e ASO: exame anulado não conta; um fato da empresa nunca conclui etapa de outra", async () => {
    await admin`insert into health_exams
      (org_id, employee_id, company_id, exam_type, performed_at, aptitude,
       annulled_at, annulled_by, annulment_reason)
      values ('org_a', ${EMPLOYEE}, ${COMPANY}, 'admissional', current_date - 2, 'fit',
        now(), ${X.owner}, 'Anulação fictícia de teste.')`;
    expect(statusOf(await trailAs(OWNER))["med.first_exam"]).toBe("todo");
    await admin`insert into health_exams
      (org_id, employee_id, company_id, exam_type, performed_at, aptitude)
      values ('org_a', ${EMPLOYEE}, ${COMPANY}, 'admissional', current_date - 1, 'fit')`;
    const trail = await trailAs(OWNER);
    expect(statusOf(trail)["med.first_exam"]).toBe("done");
    expect(statusOf(trail)["med.first_aso"]).toBe("todo");
    // Princípio 2: nada da empresa da Medicina vale para a empresa A.
    const other = statusOf(await trailAs(OWNER, I.companyA));
    expect(other["med.risk_source"]).toBe("todo");
    expect(other["med.coordinator_identity"]).not.toBe("done");
  });

  it("dispensa do PCMSO em vigor (fixture própria): etapas do PCMSO não se aplicam; exame, ASO e entrega seguem", async () => {
    await admin`insert into companies (id, org_id, cnpj, razao_social, risk_grade)
      values (${EXEMPT}, 'org_a', '66777888000270', 'Dispensa Fictícia ME', 1)`;
    await admin`insert into company_modules (org_id, company_id, module, enabled)
      values ('org_a', ${EXEMPT}, 'medicine', true)`;
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by)
      values ('org_a', ${X.scoped}, ${EXEMPT}, null, 'safety', ${X.owner})`;
    await admin`insert into medical_risk_sources
      (id, org_id, company_id, kind, title, version, reference, fingerprint, registered_by)
      values (${EXEMPT_SOURCE}, 'org_a', ${EXEMPT}, 'external', 'PGR externo fictício', '1',
        'Referência fictícia', 'fp-m13-dispensa', ${X.owner})`;
    // Acidente não é agente do 1.8.6: o GES não bloqueia a dispensa.
    await admin`insert into medical_risk_entries
      (org_id, company_id, source_id, content, status, reviewed_by, reviewed_at)
      values ('org_a', ${EXEMPT}, ${EXEMPT_SOURCE},
        '{"description":"Queda fictícia no mesmo nível","exposureGroup":"GES Dispensa","agentType":"accident"}'::jsonb,
        'validated', 'prof-ficticio', now())`;
    // Datas no fuso de São Paulo, como o gatilho da 0121 (`valid_from` = data da declaração em
    // America/Sao_Paulo): com `current_date` do servidor em UTC, entre 21h e 24h (Brasília) as datas
    // divergiam e o CHECK recusava o fixture.
    await admin`insert into company_pcmso_exemption_declarations
      (org_id, company_id, kind, company_size, size_evidence, digital_declaration_on,
       risk_grade_snapshot, risk_basis_snapshot, valid_from, valid_until, declared_by)
      values ('org_a', ${EXEMPT}, 'declared', 'me', 'Evidência fictícia de porte',
        (now() at time zone 'America/Sao_Paulo')::date, 1, '{}'::jsonb,
        (now() at time zone 'America/Sao_Paulo')::date,
        ((now() at time zone 'America/Sao_Paulo')::date + interval '12 months' - interval '1 day')::date,
        ${X.owner})`;
    const rule = await runAsActor(OWNER.userId, () => getPcmsoExemption(OWNER, EXEMPT));
    expect(rule.conditions.map((c) => [c.key, c.met])).toEqual([
      ["size", true],
      ["risk_grade", true],
      ["digital_declaration", true],
      ["exposures", true],
    ]);
    expect(rule.exempt).toBe(true);
    let status = statusOf(await trailAs(OWNER, EXEMPT));
    for (const key of PCMSO_ONLY)
      expect([key, status[key]]).toEqual([key, "not_applicable"]);
    // Exames, ASO e entrega nunca são dispensados (NR-01 1.8.7.1).
    expect(status["med.first_exam"]).toBe("todo");
    for (const key of ["med.first_aso", "med.delivery"])
      expect([key, status[key]]).toEqual([key, "blocked"]);

    // P3: sem a área Saúde, a conferência da dispensa nem é lida (uma transação só).
    const before = { ...mockQueries };
    const safety = await trailAs(SAFETY, EXEMPT);
    expect(medicine(safety).state).toBe("restricted");
    expect(mockQueries.begins - before.begins).toBe(1);

    // Uma condição deixa de valer (risco físico validado no GES): obrigada de novo.
    await admin`insert into medical_risk_entries
      (org_id, company_id, source_id, content, status, reviewed_by, reviewed_at)
      values ('org_a', ${EXEMPT}, ${EXEMPT_SOURCE},
        '{"description":"Ruído fictício","exposureGroup":"GES Dispensa","agentType":"physical"}'::jsonb,
        'validated', 'prof-ficticio', now())`;
    const changed = await runAsActor(OWNER.userId, () =>
      getPcmsoExemption(OWNER, EXEMPT),
    );
    expect(changed.conditions.find((c) => c.key === "exposures")?.met).toBe(false);
    expect(changed.exempt).toBe(false);
    status = statusOf(await trailAs(OWNER, EXEMPT));
    for (const key of PCMSO_ONLY)
      expect([key, status[key]]).toEqual([
        key,
        expect.not.stringMatching("not_applicable"),
      ]);
    expect(status["med.coordinator"]).toBe("todo");
    expect(status["med.first_exam"]).toBe("todo");
  });

  it("sigilo: nenhum nome, CRM, id de conta ou dado clínico no payload", async () => {
    const payload = JSON.stringify(await trailAs(DOCTOR_ACCOUNT));
    for (const marker of [DOCTOR_NAME, DOCTOR_CRM, X.healthOnly, '"aptitude"', '"fit"'])
      expect([marker, payload.includes(marker)]).toEqual([marker, false]);
  });

  it("desempenho: uma transação e consultas constantes por empresa (sem N+1)", async () => {
    await trailAs(OWNER, I.companyA); // aquecimento
    const measure = async (c: TenantContext, id: string) => {
      const before = { ...mockQueries };
      const start = performance.now();
      await trailAs(c, id);
      return {
        queries: mockQueries.count - before.count,
        transactions: mockQueries.begins - before.begins,
        ms: Math.round(performance.now() - start),
      };
    };
    const a = await measure(OWNER, I.companyA);
    const a2 = await measure(OWNER, X.companyA2);
    for (const m of [a, a2]) expect(m.transactions).toBe(1);
    expect(a2.queries).toBe(a.queries);
    // Falha no grupo da Medicina (2ª consulta): ainda uma transação, sem consulta a mais.
    await admin.unsafe("revoke select on public.pcmso_text_blocks from app_runtime");
    let failed: Awaited<ReturnType<typeof measure>> | null = null;
    try {
      failed = await measure(OWNER, I.companyA);
    } finally {
      await admin.unsafe("grant select on public.pcmso_text_blocks to app_runtime");
    }
    expect(failed?.transactions).toBe(1);
    expect(failed!.queries).toBeLessThanOrEqual(a.queries);
    const out = process.env.M13_MEASURE_FILE;
    if (out)
      writeFileSync(
        out,
        JSON.stringify({ companyA: a, companyA2: a2, medicineGroupFailed: failed }),
      );
  });

  it("falha no grupo da Medicina: etapas 'error' (nunca pendentes), PGR e estado do serviço seguem", async () => {
    await admin.unsafe("revoke select on public.pcmso_text_blocks from app_runtime");
    try {
      const trail = await trailAs(OWNER);
      expect(medicine(trail).state).toBe("active");
      const status = statusOf(trail);
      expect(status["med.enable"]).toBe("done");
      expect(status["med.first_exam"]).toBe("error");
      expect(status["med.pcmso_signed"]).toBe("error");
      expect(trail.documents.pcmso).not.toBeNull();
    } finally {
      await admin.unsafe("grant select on public.pcmso_text_blocks to app_runtime");
    }
  });
});
