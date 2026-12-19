/**
 * F6b (NOB-110, lacuna 9): comunicação da Medicina ao PGR (NR-7 7.5.5, 7.5.19.4, 7.5.19.5 d)
 * contra Postgres efêmero. Só o coordenador em vigor cria; grupo, nunca trabalhador; CPF recusado
 * (app e banco); equipe do PGR dá ciência, responde (com plano de ação de origem nova) e encerra;
 * autor cancela só antes da ciência; PGR externo com envio registrado; módulos (só PGR, só
 * Medicina, ambos: R10); só inclusão; cliente 403; outro tenant 404; pendências. Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { todayInSaoPaulo } from "@/shared/dates";
import {
  createActionPlan,
  getActionPlanById,
} from "@/shared/db/repositories/action-plans";
import { deleteCompany } from "@/shared/db/repositories/companies";
import {
  getPendingItemGroups as getPendingItems,
  readPending,
} from "@/shared/db/repositories/pending-items";
import type { PendingProviderKey } from "@/shared/domains/platform/pending-providers";

/** M4: o provedor da página de Pendências conta o MESMO que o grupo legado (paridade). */
const providerCounts = (key: PendingProviderKey) =>
  readPending("org_a", "", (r) => r.counts(key));
import {
  createPgrCommunication,
  getPgrCommunication,
  listPgrCommunicationScopes,
  listPgrCommunications,
  recordPgrCommunicationEvent,
} from "@/shared/server/medicine/pgr-communication-core";
import {
  GET as LIST,
  POST as CREATE,
} from "@/app/api/v1/companies/[id]/pgr-communications/route";
import { GET as GET_ONE } from "@/app/api/v1/pgr-communications/[id]/route";
import { POST as EVENT } from "@/app/api/v1/pgr-communications/[id]/events/route";
import { adminClient, applyMigrations } from "../_helpers/db";
import { MEDICINE_IDS as M, seedMedicine } from "../_helpers/medicine-seed";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";
import { linkByInvitation } from "../_helpers/professional-link";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const owner: TenantContext = {
  tenantId: "org_a",
  userId: "owner",
  role: "owner",
  plan: "free",
};
const staff: TenantContext = { ...owner, userId: "staff", role: "collaborator" };
const coordinator: TenantContext = { ...owner, userId: "coord", role: "collaborator" };
const other: TenantContext = { ...owner, userId: "other-doc", role: "collaborator" };
const client: TenantContext = { ...owner, userId: "client", role: "client" };
const ownerB: TenantContext = {
  tenantId: "org_b",
  userId: "owner-b",
  role: "owner",
  plan: "pro",
};
const COORDINATOR = "aaaaaaaa-0000-4000-8000-000000000091";
const OTHER_DOCTOR = "aaaaaaaa-0000-4000-8000-000000000092";
const GES_A2 = "aaaaaaaa-0000-4000-8000-0000000000e2";
const WU_A2 = "aaaaaaaa-0000-4000-8000-0000000000e3";

const body = (extra: Record<string, unknown> = {}) => ({
  basis: "excessive_exposure",
  scopeKind: "ges",
  scopeId: I.gesA,
  subject: "Exposição a ruído no GES A",
  description:
    "Audiometrias do grupo sugerem exposição acima da prevista no inventário de riscos.",
  destination: "internal_pgr",
  ...extra,
});

const req = (ctx: TenantContext, method = "GET", payload?: unknown) =>
  new NextRequest("http://localhost/api/v1/x", {
    method,
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": ctx.tenantId,
      "x-dev-user": ctx.userId,
      "x-dev-role": ctx.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

(enabled ? describe : describe.skip)("F6b — comunicação Medicina → PGR (NOB-110)", () => {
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
    await seedMedicine(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('coord','c@example.test'),('other-doc','x@example.test'),('client','cl@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_a','coord','collaborator'),('org_a','other-doc','collaborator'),('org_a','client','client'),('org_b','owner-b','owner')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, status) values
      (${COORDINATOR}, 'org_a', 'Dra. Coordenadora Fictícia', '91001', 'physician', 'active'),
      (${OTHER_DOCTOR}, 'org_a', 'Dr. Outro Fictício', '91002', 'physician', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${COORDINATOR}, '2026-01-01', 'owner'),
             ('org_a', ${M.companyA2}, ${COORDINATOR}, '2026-01-01', 'owner')`;
    await admin.unsafe(`
      insert into work_units (id, org_id, company_id, name, description) values
        ('${WU_A2}','org_a','${M.companyA2}','WU A2','desc');
      insert into ges (id, org_id, company_id, work_unit_id, name) values
        ('${GES_A2}','org_a','${M.companyA2}','${WU_A2}','GES só Medicina');
    `);
    await linkByInvitation(owner, COORDINATOR, {
      userId: "coord",
      reason: "Coordenadora fictícia.",
    });
    await linkByInvitation(owner, OTHER_DOCTOR, {
      userId: "other-doc",
      reason: "Médico sem designação.",
    });
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
  });

  const asRuntime = <T>(
    actor: string,
    fn: (tx: postgres.TransactionSql) => Promise<T>,
    org = "org_a",
  ) =>
    runtime.begin(async (tx) => {
      await tx`select set_config('app.current_org', ${org}, true)`;
      await tx`select set_config('app.current_actor', ${actor}, true)`;
      return fn(tx);
    }) as Promise<T>;

  it("só o coordenador em vigor cria; grupo, nunca trabalhador; aviso de grupo pequeno", async () => {
    const list = await listPgrCommunications(staff, I.companyA);
    expect(list).toMatchObject({
      items: [],
      canCreate: false,
      medicine: true,
      pgr: true,
    });
    expect((await listPgrCommunications(coordinator, I.companyA)).canCreate).toBe(true);
    expect((await listPgrCommunications(other, I.companyA)).canCreate).toBe(false);
    for (const ctx of [owner, staff, other])
      await expect(createPgrCommunication(ctx, I.companyA, body())).rejects.toMatchObject(
        {
          code: "FORBIDDEN",
        },
      );
    const created = await createPgrCommunication(coordinator, I.companyA, body());
    expect(created).toMatchObject({
      status: "sent",
      scopeLabel: "GES A",
      authorName: "Dra. Coordenadora Fictícia",
      // O autor não dá ciência nem responde pelo PGR (outra pessoa da equipe): só cancela.
      availableEvents: ["cancelled"],
    });
    // GES A tem 1 ativo: aviso de grupo pequeno, sem bloqueio.
    expect(created.smallGroupWarning).toMatch(/identificar/);
    const scopes = await listPgrCommunicationScopes(coordinator, I.companyA);
    expect(scopes.find((s) => s.id === I.gesA)).toMatchObject({ activeCount: 1 });
    // Nenhum trabalhador no contrato.
    const json = JSON.stringify(await getPgrCommunication(staff, created.id));
    expect(json).not.toMatch(/employee/i);
    expect(json).not.toMatch(/cpf/i);
    // O banco recusa outro médico e o colaborador (insert direto).
    for (const [actor, medico] of [
      ["other-doc", OTHER_DOCTOR],
      ["staff", COORDINATOR],
    ])
      await expect(
        asRuntime(
          actor,
          (tx) => tx`insert into medical_pgr_communications
            (org_id, company_id, basis, scope_kind, ges_id, scope_label, subject, description, destination, authored_by_medico_id, created_by)
            values ('org_a', ${I.companyA}, 'other', 'ges', ${I.gesA}, 'x', 'Assunto fictício',
              'Descrição fictícia com mais de vinte letras.', 'internal_pgr', ${medico}, ${actor})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
  });

  it("CPF recusado (app e banco); grupo de outra empresa recusado", async () => {
    await expect(
      createPgrCommunication(
        coordinator,
        I.companyA,
        body({ description: "Trabalhador 123.456.789-09 com perda auditiva no grupo." }),
      ),
    ).rejects.toMatchObject({ issues: expect.any(Array) });
    await expect(
      asRuntime(
        "coord",
        (tx) => tx`insert into medical_pgr_communications
          (org_id, company_id, basis, scope_kind, ges_id, scope_label, subject, description, destination, authored_by_medico_id, created_by)
          values ('org_a', ${I.companyA}, 'other', 'ges', ${I.gesA}, 'x', 'Assunto fictício',
            'Caso do CPF 12345678909 no grupo fictício.', 'internal_pgr', ${COORDINATOR}, 'coord')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      createPgrCommunication(coordinator, I.companyA, body({ scopeId: GES_A2 })),
    ).rejects.toMatchObject({ cause: { code: "23514" } });
    const res = await CREATE(
      req(coordinator, "POST", body({ subject: "CPF 123.456.789-09" })),
      params(I.companyA),
    );
    expect(res.status).toBe(422);
  });

  it("equipe do PGR: ciência, resposta com plano de ação de origem nova e encerramento", async () => {
    const res = await CREATE(req(coordinator, "POST", body()), params(I.companyA));
    expect(res.status).toBe(201);
    const created = await res.json();
    const asStaff = await getPgrCommunication(staff, created.id);
    expect(asStaff.availableEvents).toEqual(["acknowledged", "responded"]);
    // O médico não dá ciência pelo PGR; o banco recusa também.
    await expect(
      recordPgrCommunicationEvent(other, created.id, { kind: "closed" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const ack = await recordPgrCommunicationEvent(staff, created.id, {
      kind: "acknowledged",
    });
    expect(ack).toMatchObject({ status: "acknowledged" });
    expect(ack.availableEvents).toEqual(["responded", "closed"]);
    // O autor não cancela depois da ciência (app e banco).
    await expect(
      recordPgrCommunicationEvent(coordinator, created.id, { kind: "cancelled" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      asRuntime(
        "coord",
        (tx) => tx`insert into medical_pgr_communication_events
          (org_id, company_id, communication_id, kind, actor_user_id)
          values ('org_a', ${I.companyA}, ${created.id}, 'cancelled', 'coord')`,
      ),
    ).rejects.toMatchObject({ code: "23514" });
    // Plano de ação com a comunicação de origem; o snapshot mostra assunto e grupo.
    const plan = await createActionPlan("org_a", {
      originType: "medical_communication",
      originId: created.id,
      what: "Revisar o inventário de ruído",
      why: "Comunicação da Medicina",
      who: "SESMT",
      where: "GES A",
      how: "Nova avaliação quantitativa",
    } as never);
    const detail = (await getActionPlanById("org_a", plan.id))!;
    expect(detail.origin).toMatchObject({
      type: "medical_communication",
      title: "Exposição a ruído no GES A — GES A",
      removed: false,
    });
    expect(JSON.stringify(detail.origin)).not.toMatch(/Audiometrias/);
    await expect(
      createActionPlan("org_a", {
        originType: "medical_communication",
        originId: I.gesA,
        what: "x",
        why: "x",
        who: "x",
        where: "x",
        how: "x",
      } as never),
    ).rejects.toMatchObject({ code: "FK_NOT_FOUND" });
    const ev = await EVENT(
      req(staff, "POST", {
        kind: "responded",
        note: "Inventário será revisado com nova medição.",
        actionPlanId: plan.id,
      }),
      params(created.id),
    );
    expect(ev.status).toBe(201);
    expect(await ev.json()).toMatchObject({ status: "responded" });
    const closed = await recordPgrCommunicationEvent(staff, created.id, {
      kind: "closed",
    });
    expect(closed).toMatchObject({ status: "closed", availableEvents: [] });
    await expect(
      recordPgrCommunicationEvent(staff, created.id, {
        kind: "responded",
        note: "Mais uma resposta depois de encerrada.",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("autor cancela antes da ciência; outra conta não cancela", async () => {
    const created = await createPgrCommunication(coordinator, I.companyA, body());
    await expect(
      recordPgrCommunicationEvent(staff, created.id, { kind: "cancelled" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      asRuntime(
        "staff",
        (tx) => tx`insert into medical_pgr_communication_events
          (org_id, company_id, communication_id, kind, actor_user_id)
          values ('org_a', ${I.companyA}, ${created.id}, 'cancelled', 'staff')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    const cancelled = await recordPgrCommunicationEvent(coordinator, created.id, {
      kind: "cancelled",
    });
    expect(cancelled.status).toBe("cancelled");
    expect((await getPendingItems("org_a")).medicalCommunicationsOpenTotal).toBe(0);
    expect(await providerCounts("medical_communications_open")).toEqual({
      ok: true,
      value: { count: 0, overdue: 0 },
    });
  });

  it("PGR externo (empresa só Medicina): envio registrado, sem ciência; sem PGR no sistema → 422", async () => {
    await expect(
      createPgrCommunication(coordinator, M.companyA2, body({ scopeId: GES_A2 })),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const created = await createPgrCommunication(
      coordinator,
      M.companyA2,
      body({ scopeId: GES_A2, destination: "external_pgr" }),
    );
    expect((await getPgrCommunication(staff, created.id)).availableEvents).toEqual([
      "delivered_externally",
    ]);
    await expect(
      recordPgrCommunicationEvent(staff, created.id, { kind: "acknowledged" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      recordPgrCommunicationEvent(staff, created.id, {
        kind: "delivered_externally",
        note: "Enviado por e-mail ao responsável externo.",
        deliveredOn: "2099-01-01",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const delivered = await recordPgrCommunicationEvent(staff, created.id, {
      kind: "delivered_externally",
      note: "Enviado por e-mail ao responsável externo.",
      deliveredOn: todayInSaoPaulo(),
    });
    expect(delivered.status).toBe("delivered");
    const closed = await recordPgrCommunicationEvent(owner, created.id, {
      kind: "closed",
    });
    expect(closed.status).toBe("closed");
  });

  it("R10: visível com Medicina, com PGR, com os dois; sem nenhum, não", async () => {
    const created = await createPgrCommunication(coordinator, I.companyA, body());
    const count = async (actor = "staff") =>
      (
        await asRuntime(
          actor,
          (tx) =>
            tx`select count(*)::int as n from medical_pgr_communications where id = ${created.id}`,
        )
      )[0].n as number;
    expect(await count()).toBe(1);
    // Só PGR: a equipe do PGR lê e responde.
    await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'medicine'`;
    expect(await count()).toBe(1);
    expect((await listPgrCommunications(staff, I.companyA)).items).toHaveLength(1);
    expect(
      (await recordPgrCommunicationEvent(staff, created.id, { kind: "acknowledged" }))
        .status,
    ).toBe("acknowledged");
    // Só Medicina: a equipe da Medicina lê; a do PGR não age (sem módulo PGR).
    await admin`update company_modules set enabled = true where company_id = ${I.companyA} and module = 'medicine'`;
    await admin`update company_modules set enabled = false where company_id = ${I.companyA} and module = 'pgr'`;
    expect(await count()).toBe(1);
    expect((await getPgrCommunication(staff, created.id)).availableEvents).toEqual([]);
    // Nenhum dos dois: invisível.
    await admin`update company_modules set enabled = false where company_id = ${I.companyA}`;
    expect(await count()).toBe(0);
    await expect(listPgrCommunications(staff, I.companyA)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("só inclusão; cliente 403; outro tenant 404; pendência; empresa não sai com comunicação", async () => {
    const created = await createPgrCommunication(coordinator, I.companyA, body());
    for (const stmt of [
      (tx: postgres.TransactionSql) =>
        tx`update medical_pgr_communications set subject = 'Outro assunto' where id = ${created.id}`,
      (tx: postgres.TransactionSql) =>
        tx`delete from medical_pgr_communications where id = ${created.id}`,
      (tx: postgres.TransactionSql) =>
        tx`delete from medical_pgr_communication_events where communication_id = ${created.id}`,
    ])
      await expect(asRuntime("owner", stmt)).rejects.toMatchObject({ code: "42501" });
    expect((await LIST(req(client), params(I.companyA))).status).toBe(403);
    expect((await CREATE(req(client, "POST", body()), params(I.companyA))).status).toBe(
      403,
    );
    expect((await GET_ONE(req(ownerB), params(created.id))).status).toBe(404);
    expect((await LIST(req(ownerB), params(I.companyA))).status).toBe(404);
    expect(
      (await EVENT(req(ownerB, "POST", { kind: "acknowledged" }), params(created.id)))
        .status,
    ).toBe(404);
    const [{ n }] = await asRuntime(
      "owner-b",
      (tx) => tx`select count(*)::int as n from medical_pgr_communications`,
      "org_b",
    );
    expect(n).toBe(0);
    const pending = await getPendingItems("org_a");
    expect(pending.medicalCommunicationsOpenTotal).toBe(1);
    expect(await providerCounts("medical_communications_open")).toMatchObject({
      ok: true,
      value: { count: 1, overdue: 0, focus: I.companyA },
    });
    expect(pending.medicalCommunicationsOpen[0]).toMatchObject({
      href: `/companies/${I.companyA}/pgr-communications/${created.id}`,
    });
    await expect(deleteCompany("org_a", I.companyA)).rejects.toMatchObject({
      code: "IN_USE",
    });
  });
});
