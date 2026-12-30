/**
 * Verificação independente da identidade profissional (NOB-158), vínculos legados (NOB-159) e
 * único owner médico (NOB-160), contra Postgres efêmero:
 * - acesso clínico só com identidade verificada por operador designado, independente do escritório;
 * - conta alternativa do owner, segundo owner, verificação forjada e operador verificando a si mesmo
 *   são barrados (servidor e SQL);
 * - vínculo legado exige verificação E reconfirmação da própria conta;
 * - revogação, expiração e mudança de CRM/UF cortam o acesso;
 * - autovínculo do único owner é concluído só com verificação independente.
 * Dados fictícios.
 */
import type postgres from "postgres";
import { NextRequest } from "next/server";
jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
// Gate de master da fila do operador (sessão Clerk real; o bypass dev não o substitui).
jest.mock("@/shared/auth/require-master", () => ({ requireMaster: jest.fn() }));
import { ForbiddenError } from "@/shared/auth/errors";
import { requireMaster } from "@/shared/auth/require-master";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { closeVerifierConnection } from "@/shared/db/identity-verifier-db";
import { isActorCompanyCoordinator } from "@/shared/db/repositories/medico-user-links";
import {
  challengeMatches,
  currentChallengeCode,
} from "@/shared/server/medicine/identity-challenge";
import {
  approveVerification,
  myProfessionalIdentity,
  reconfirmLink,
  rejectRequest,
  requestVerification,
  revokeVerification,
  revokeVerifierApprovalsBatch,
  verificationQueue,
  verifierApprovals,
} from "@/shared/server/medicine/identity-verification-core";
import {
  actOnInvitation,
  invite,
} from "@/shared/server/medicine/professional-links-core";
import { GET as MY_IDENTITY } from "@/app/api/v1/me/professional-identity/route";
import { POST as REQUEST } from "@/app/api/v1/me/professional-identity/requests/route";
import {
  GET as QUEUE,
  POST as APPROVE,
} from "@/app/api/v1/admin/identity-verifications/route";
import { approveIdentityVerificationAction } from "@/shared/server/actions/medicine/professional-identity";
import { POST as REJECT } from "@/app/api/v1/admin/identity-verifications/requests/[id]/reject/route";
import { POST as REVOKE } from "@/app/api/v1/admin/identity-verifications/[id]/revoke/route";
import { GET as VERIFIER_APPROVALS } from "@/app/api/v1/admin/identity-verifiers/[userId]/approvals/route";
import { POST as REVOKE_VERIFIER_APPROVALS } from "@/app/api/v1/admin/identity-verifiers/[userId]/approvals/revoke/route";
import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";
import { linkByInvitation } from "../_helpers/professional-link";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;
const ctxOf = (
  userId: string,
  role: TenantContext["role"] = "collaborator",
): TenantContext => ({
  tenantId: "org_a",
  userId,
  role,
  plan: "free",
});
const owner = ctxOf("owner", "owner");
const owner2 = ctxOf("owner2", "owner");
const doctor = ctxOf("doctor");
const alt = ctxOf("owner-alt");
const staff = ctxOf("staff");
const VERIFIER = "verifier";
const VERIFIER_MEMBER = "verifier-member";
const UNDESIGNATED = "master-nd";
const VERIFIER_2 = "verifier-2";
const M1 = "aaaaaaaa-0000-4000-8000-000000000081";
const M2 = "aaaaaaaa-0000-4000-8000-000000000082";
const REASON = "Profissional fictício com acesso próprio.";
const CHECKLIST = {
  identityDocument: true,
  professionalDocument: true,
  registryStatus: true,
  personMatches: true,
  accountControl: true,
};

const req = (
  userId: string,
  role: string,
  method = "GET",
  body?: unknown,
  tenant = "org_a",
) =>
  new NextRequest("http://localhost/api/v1/me", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": tenant,
      "x-dev-user": userId,
      "x-dev-role": role,
    },
  });

(enabled ? describe : describe.skip)("Identidade profissional (NOB-158/159/160)", () => {
  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };
  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
    // Conta de login do operador (membro do papel identity_verifier), como a infraestrutura faria.
    await admin.unsafe(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'identity_verifier_test') THEN
        CREATE ROLE identity_verifier_test LOGIN PASSWORD 'identity_verifier_test' IN ROLE identity_verifier;
      END IF; END $$;`);
    const url = new URL(process.env.INTEGRATION_APP_RUNTIME_URL!);
    url.username = "identity_verifier_test";
    url.password = "identity_verifier_test";
    process.env.IDENTITY_VERIFIER_DATABASE_URL = url.toString();
    process.env.IDENTITY_CHALLENGE_SECRET = "segredo-ficticio-de-teste";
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
    await closeVerifierConnection();
    await runtime?.end({ timeout: 5 });
    await admin?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    await admin`delete from identity_verifiers`;
    await admin`insert into users (id,email) values ('owner','o@example.test'),('owner2','o2@example.test'),('doctor','d@example.test'),('owner-alt','oa@example.test'),('staff','s@example.test'),('verifier','v@example.test'),('verifier-member','vm@example.test'),('master-nd','m@example.test'),('verifier-2','v2@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','owner2','owner'),('org_a','doctor','collaborator'),('org_a','owner-alt','collaborator'),('org_a','staff','collaborator'),('org_a','verifier-member','collaborator'),('org_b','owner-b','owner')`;
    await admin`insert into identity_verifiers (user_id, designated_by) values ('verifier','ops-provisioning'),('verifier-member','ops-provisioning'),('verifier-2','ops-provisioning')`;
    await admin`insert into medicos (id, org_id, name, crm, profession, registration_uf, status) values
      (${M1}, 'org_a', 'Dra. Coordenadora Fictícia', '90001', 'physician', 'MA', 'active'),
      (${M2}, 'org_a', 'Dr. Segundo Fictício', '90002', 'physician', 'MA', 'active')`;
    await admin`insert into pcmso_coordinator_assignments (org_id, company_id, medico_id, starts_on, created_by)
      values ('org_a', ${I.companyA}, ${M1}, '2026-01-01', 'owner')`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    (requireMaster as jest.Mock).mockReset();
    (requireMaster as jest.Mock).mockRejectedValue(
      new ForbiddenError("Acesso restrito a administradores da plataforma."),
    );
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
  const approval = (
    requestId: string,
    userId: string,
    overrides: Record<string, unknown> = {},
  ) => ({
    requestId,
    method: "live_video",
    crm: "90001",
    registrationUf: "MA",
    registrySource: "Consulta pública fictícia do CFM",
    evidenceRef: "Ata fictícia da chamada de vídeo",
    challengeCode: currentChallengeCode(requestId, userId),
    checklist: CHECKLIST,
    ...overrides,
  });
  /** Código de 6 dígitos que não confere em nenhuma das duas janelas válidas. */
  const wrongCode = (requestId: string, userId: string) => {
    for (let n = 0; ; n += 1) {
      const code = String(n).padStart(6, "0");
      if (!challengeMatches(requestId, userId, code)) return code;
    }
  };
  const linkDoctor = () =>
    linkByInvitation(owner, M1, { userId: "doctor", reason: REASON }, undefined, {
      verify: false,
    });

  it("vínculo sem verificação não dá acesso; pedido, desafio e aprovação independente liberam", async () => {
    await linkDoctor();
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    const [mine] = await myProfessionalIdentity(doctor);
    expect(mine).toMatchObject({
      status: "in_review",
      clinicalAccess: false,
      openRequestId: requestId,
    });
    expect(mine.challengeCode).toMatch(/^\d{6}$/);
    await expect(requestVerification(doctor, { medicoId: M1 })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    // Código errado, checklist incompleto e CRM divergente → recusados.
    await expect(
      approveVerification(
        VERIFIER,
        approval(requestId, "doctor", { challengeCode: wrongCode(requestId, "doctor") }),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      approveVerification(
        VERIFIER,
        approval(requestId, "doctor", {
          checklist: { ...CHECKLIST, personMatches: false },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      approveVerification(VERIFIER, approval(requestId, "doctor", { crm: "99999" })),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await approveVerification(VERIFIER, approval(requestId, "doctor"));
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    const [after] = await myProfessionalIdentity(doctor);
    expect(after).toMatchObject({ status: "verified", clinicalAccess: true });
    const queue = await verificationQueue(VERIFIER);
    expect(queue.pending).toHaveLength(0);
    expect(queue.active).toHaveLength(1);
    expect(JSON.stringify(queue)).not.toMatch(/cid|diagn/i);
  });

  it("conta alternativa do owner e segundo owner sob controle não obtêm acesso clínico sem verificação", async () => {
    // Owner convida um e-mail próprio adicional: a conta aceita sozinha, mas sem verificação não há acesso.
    await linkByInvitation(
      owner,
      M1,
      { userId: "owner-alt", reason: REASON },
      undefined,
      {
        verify: false,
      },
    );
    expect(await isActorCompanyCoordinator(alt, I.companyA)).toBe(false);
    // Autovínculo aprovado por um segundo owner: o vínculo nasce, mas sem verificação não há acesso.
    await linkByInvitation(owner, M2, { userId: "owner", reason: REASON }, owner2, {
      verify: false,
    });
    expect(
      (await myProfessionalIdentity(owner)).find((i) => i.medicoId === M2)
        ?.clinicalAccess,
    ).toBe(false);
    // Nem o owner nem a conta alternativa conseguem se declarar verificados ou operadores.
    for (const actor of ["owner", "owner-alt", "owner2"]) {
      await expect(
        asRuntime(
          actor,
          (tx) =>
            tx`insert into professional_identity_verifications (org_id, request_id, medico_id, user_id, crm, registration_uf, method, checklist, registry_source, evidence_ref, verified_by, expires_at)
              select 'org_a', id, medico_id, user_id, '90001', 'MA', 'in_person', ${tx.json(CHECKLIST)}, 'Forjada', 'Ref. forjada', ${actor}, now() + interval '1 month'
              from professional_identity_requests limit 1`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        asRuntime(
          actor,
          (tx) =>
            tx`insert into identity_verifiers (user_id, designated_by) values (${actor}, ${actor})`,
        ),
      ).rejects.toMatchObject({ code: "42501" });
    }
    // Owner não é operador designado: a fila e a aprovação são recusadas.
    await expect(verificationQueue("owner")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("operador não verifica a si mesmo nem conta de escritório do qual é membro; não designado é barrado", async () => {
    await linkByInvitation(
      owner,
      M2,
      { userId: "verifier-member", reason: REASON },
      undefined,
      {
        verify: false,
      },
    );
    const { id: ownReq } = await requestVerification(ctxOf(VERIFIER_MEMBER), {
      medicoId: M2,
    });
    await expect(
      approveVerification(
        VERIFIER_MEMBER,
        approval(ownReq, VERIFIER_MEMBER, { crm: "90002" }),
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await linkDoctor();
    const { id: docReq } = await requestVerification(doctor, { medicoId: M1 });
    // Membro do escritório, mesmo designado, não verifica.
    await expect(
      approveVerification(VERIFIER_MEMBER, approval(docReq, "doctor")),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Master sem designação no banco.
    await expect(verificationQueue(UNDESIGNATED)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      approveVerification(UNDESIGNATED, approval(docReq, "doctor")),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Designação revogada → perde o poder.
    await admin`update identity_verifiers set revoked_at=now(), revoked_by='ops', revoke_reason='Saída fictícia.' where user_id=${VERIFIER}`;
    await expect(
      approveVerification(VERIFIER, approval(docReq, "doctor")),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("app_runtime: sem escrita em verificações, decisões e designação; sem leitura da designação; isolamento", async () => {
    await linkDoctor();
    await requestVerification(doctor, { medicoId: M1 });
    for (const stmt of [
      "update professional_identity_verifications set expires_at = now() + interval '10 years'",
      "delete from professional_identity_verifications",
      "insert into professional_identity_review_events (org_id, kind, verification_id, reason, actor_user_id) values ('org_a','revoked', gen_random_uuid(), 'Forjada fictícia.', 'owner')",
      "select * from identity_verifiers",
      "delete from professional_identity_requests",
      "update medico_link_reconfirmations set user_id = 'owner'",
    ])
      await expect(asRuntime("owner", (tx) => tx.unsafe(stmt))).rejects.toMatchObject({
        code: "42501",
      });
    // Pedido em nome de outra conta → recusado pela RLS.
    await expect(
      asRuntime(
        "owner",
        (tx) =>
          tx`insert into professional_identity_requests (org_id, medico_id, user_id) values ('org_a', ${M1}, 'doctor')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // O papel do operador não lê dado clínico.
    await expect(
      admin.begin(async (tx) => {
        await tx`set local role identity_verifier`;
        return tx`select count(*) from health_exam_clinical_notes`;
      }),
    ).rejects.toMatchObject({ code: "42501" });
    // Outro tenant não vê pedidos de org_a.
    const rows = (await asRuntime(
      "owner-b",
      (tx) => tx`select count(*)::int as n from professional_identity_requests`,
      "org_b",
    )) as unknown as { n: number }[];
    expect(rows[0].n).toBe(0);
  });

  it("revogação, expiração, CRM alterado, profissional inativo e conta fora do escritório cortam o acesso", async () => {
    await linkDoctor();
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    await approveVerification(VERIFIER, approval(requestId, "doctor"));
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    await admin`update medicos set crm='90009' where id=${M1}`;
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    // NOB-162 (decisão do tech lead, 29/12/2026): restaurar o CRM NÃO reativa a verificação
    // invalidada; a própria conta pede nova verificação e o operador confere de novo.
    await admin`update medicos set crm='90001' where id=${M1}`;
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    expect((await myProfessionalIdentity(doctor))[0].status).toBe("invalidated");
    const { id: reverify } = await requestVerification(doctor, { medicoId: M1 });
    const { id: verificationId } = await approveVerification(
      VERIFIER,
      approval(reverify, "doctor"),
    );
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    await admin`update medicos set status='inactive' where id=${M1}`;
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    await admin`update medicos set status='active' where id=${M1}`;
    await admin`delete from org_memberships where user_id='doctor'`;
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','doctor','collaborator')`;
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    // Expiração simulada recuando o tempo de TODAS as verificações da conta (a ordem entre elas,
    // por data de conferência, continua a real: a invalidada é a mais antiga).
    await admin`update professional_identity_verifications set verified_at = verified_at - interval '13 months', expires_at = expires_at - interval '13 months' where medico_id=${M1} and user_id='doctor'`;
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    expect((await myProfessionalIdentity(doctor))[0].status).toBe("expired");
    await admin`update professional_identity_verifications set verified_at = now(), expires_at = now() + interval '12 months' where id=${verificationId}`;
    await revokeVerification(VERIFIER, verificationId, {
      reason: "Revogação fictícia de teste.",
    });
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    expect((await myProfessionalIdentity(doctor))[0].status).toBe("revoked");
    // Recusa de pedido novo fica registrada.
    const { id: second } = await requestVerification(doctor, { medicoId: M1 });
    await rejectRequest(VERIFIER, second, {
      reason: "Documento ilegível na sessão fictícia.",
    });
    expect((await myProfessionalIdentity(doctor))[0].status).toBe("rejected");
  });

  it("NOB-162: mudança material do cadastro invalida a verificação com trilha; restaurar não reativa; formatação não invalida", async () => {
    await linkDoctor();
    const verifyNow = async () => {
      const { id } = await requestVerification(doctor, { medicoId: M1 });
      return approveVerification(VERIFIER, approval(id, "doctor"));
    };
    const v1 = await verifyNow();
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    const invalidations = () =>
      admin`select verification_id, actor_user_id, reason from professional_identity_review_events where kind = 'invalidated' order by occurred_at`;

    // Só formatação (pontuação, espaços, caixa, zeros à esquerda), pelo app_runtime do owner:
    // nenhuma invalidação, o acesso continua. (A UF já é normalizada pelo CHECK do cadastro.)
    for (const [crm, uf, name] of [
      ["90.001", "MA", "Dra. Coordenadora Fictícia"],
      ["090001", "MA", "Dra Coordenadora  Fictícia"],
      [" 90-001 ", "MA", "DRA. COORDENADORA FICTíCIA"],
      ["90001", "MA", "Dra. Coordenadora Fictícia"],
    ]) {
      await asRuntime(
        "owner",
        (tx) =>
          tx`update medicos set crm = ${crm}, registration_uf = ${uf}, name = ${name} where id = ${M1}`,
      );
      // Em cada passo, não só no fim: formatação nunca corta o acesso.
      expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    }
    expect(await invalidations()).toHaveLength(0);

    // Mudança material pelo owner (app_runtime): invalida na hora, com trilha (quem, qual
    // verificação, motivo); o app_runtime continua sem gravar eventos de decisão diretamente.
    await asRuntime(
      "owner",
      (tx) => tx`update medicos set crm = '90010' where id = ${M1}`,
    );
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    expect(await invalidations()).toEqual([
      {
        verification_id: v1.id,
        actor_user_id: "owner",
        reason: expect.stringMatching(/registro profissional/i),
      },
    ]);
    await expect(
      asRuntime(
        "owner",
        (tx) =>
          tx`insert into professional_identity_review_events (org_id, kind, verification_id, reason, actor_user_id) values ('org_a', 'invalidated', ${v1.id}, 'Forjada pelo escritório.', 'owner')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    // Restaurar o atributo anterior NÃO reativa a verificação invalidada.
    await asRuntime(
      "owner",
      (tx) => tx`update medicos set crm = '90001' where id = ${M1}`,
    );
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    expect((await myProfessionalIdentity(doctor))[0]).toMatchObject({
      status: "invalidated",
      clinicalAccess: false,
    });
    // A fila do operador não a lista como vigente; a renovação devolve o acesso.
    expect(
      (await verificationQueue(VERIFIER)).active.find((v) => v.verificationId === v1.id),
    ).toBeUndefined();
    const v2 = await verifyNow();
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);

    // UF, categoria profissional e nome (material) também invalidam, e a volta não reativa.
    const material: [string, string][] = [
      ["registration_uf", "PI"],
      ["profession", "psychologist"],
      ["name", "Dra. Outra Pessoa Fictícia"],
    ];
    let previous = v2.id;
    for (const [column, value] of material) {
      const [before] =
        await admin`select registration_uf, profession, name from medicos where id = ${M1}`;
      await admin.unsafe(
        `update medicos set ${column} = $1${column === "profession" ? "::medical_profession, rqe = null" : ""} where id = $2`,
        [value, M1],
      );
      expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
      await admin`update medicos set registration_uf = ${before.registration_uf}, profession = ${before.profession}, name = ${before.name} where id = ${M1}`;
      expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
      const [event] =
        await admin`select actor_user_id from professional_identity_review_events where kind = 'invalidated' and verification_id = ${previous}`;
      // Sem conta na sessão (manutenção por SQL), a trilha registra o papel do banco.
      expect(event.actor_user_id).toMatch(/^system:/);
      previous = (await verifyNow()).id;
      expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    }
    // Histórico preservado: nenhuma verificação apagada ou reescrita.
    const [{ n }] =
      await admin`select count(*)::int as n from professional_identity_verifications where medico_id = ${M1}`;
    expect(n).toBe(5);
  });

  it("NOB-162: operador revogado não aprova mais; aprovações anteriores ficam; revisão e revogação em lote auditáveis", async () => {
    await linkDoctor();
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    const { id: v1 } = await approveVerification(
      VERIFIER_2,
      approval(requestId, "doctor"),
    );
    // Segunda conta, aprovada pelo outro operador (não entra na revisão do VERIFIER_2).
    await linkByInvitation(owner, M2, { userId: "staff", reason: REASON }, undefined, {
      verify: false,
    });
    const { id: staffRequest } = await requestVerification(staff, { medicoId: M2 });
    await approveVerification(
      VERIFIER,
      approval(staffRequest, "staff", { crm: "90002" }),
    );
    // Revogação da designação (provisionamento no banco).
    await admin`update identity_verifiers set revoked_at = now(), revoked_by = 'ops-provisioning', revoke_reason = 'Incidente fictício de conta do operador.' where user_id = ${VERIFIER_2}`;
    // Bloqueia novas aprovações, mas não invalida indiscriminadamente as anteriores.
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    await expect(verificationQueue(VERIFIER_2)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    // Revisão: lista as aprovações do operador revisado, com a situação de cada uma.
    const review = await verifierApprovals(VERIFIER, VERIFIER_2);
    expect(review).toMatchObject({ designationRevoked: true });
    expect(review.items).toEqual([
      expect.objectContaining({ verificationId: v1, userId: "doctor", state: "active" }),
    ]);
    // Operador não designado não revisa nem revoga; motivo curto é recusado.
    await expect(verifierApprovals(UNDESIGNATED, VERIFIER_2)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      revokeVerifierApprovalsBatch(VERIFIER, VERIFIER_2, { reason: "curto" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // Operador ativo não tem as aprovações revogadas em lote.
    await expect(
      revokeVerifierApprovalsBatch(VERIFIER_2, VERIFIER, {
        reason: "Tentativa fictícia de lote contra operador ativo.",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      revokeVerifierApprovalsBatch(VERIFIER, VERIFIER, {
        reason: "Tentativa fictícia de lote contra operador ativo.",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // REST (master pela sessão real): revisão e lote.
    (requireMaster as jest.Mock).mockResolvedValue({ userId: VERIFIER });
    const params = { params: Promise.resolve({ userId: VERIFIER_2 }) };
    const listed = await VERIFIER_APPROVALS(
      req(VERIFIER, "owner", "GET", undefined, "org_b"),
      params,
    );
    expect(listed.status).toBe(200);
    expect((await listed.json()).items).toHaveLength(1);
    const batch = await REVOKE_VERIFIER_APPROVALS(
      req(
        VERIFIER,
        "owner",
        "POST",
        { reason: "Operador fictício comprometido." },
        "org_b",
      ),
      { params: Promise.resolve({ userId: VERIFIER_2 }) },
    );
    expect(batch.status).toBe(201);
    expect(await batch.json()).toEqual({ revoked: [v1] });
    // Trilha: decisão do operador que agiu, com o motivo; o acesso cai na hora.
    const events =
      await admin`select kind, actor_user_id, reason from professional_identity_review_events where verification_id = ${v1}`;
    expect(events).toEqual([
      {
        kind: "revoked",
        actor_user_id: VERIFIER,
        reason: expect.stringContaining("Operador fictício comprometido."),
      },
    ]);
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    expect((await verifierApprovals(VERIFIER, VERIFIER_2)).items[0].state).toBe(
      "revoked",
    );
    // Reaplicar não duplica; a aprovação do outro operador não foi tocada.
    expect(
      await revokeVerifierApprovalsBatch(VERIFIER, VERIFIER_2, {
        reason: "Operador fictício comprometido.",
      }),
    ).toEqual({ revoked: [] });
    expect(
      (await myProfessionalIdentity(staff)).find((i) => i.medicoId === M2),
    ).toMatchObject({ status: "verified", clinicalAccess: true });
  });

  it("NOB-159: vínculo legado precisa de verificação E reconfirmação da própria conta", async () => {
    const [legacy] =
      await admin`insert into medico_user_links (org_id, medico_id, user_id, reason, linked_by)
      values ('org_a', ${M1}, 'doctor', 'Vínculo legado fictício', 'owner') returning id`;
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    await approveVerification(VERIFIER, approval(requestId, "doctor"));
    // Verificado, mas sem reconfirmação: continua sem acesso.
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    expect((await myProfessionalIdentity(doctor))[0]).toMatchObject({
      legacy: true,
      needsReconfirmation: true,
      status: "verified",
      clinicalAccess: false,
    });
    // Reconfirmação por outra conta → recusada (servidor e SQL).
    await expect(reconfirmLink(staff, legacy.id)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      asRuntime(
        "staff",
        (tx) =>
          tx`insert into medico_link_reconfirmations (org_id, link_id, user_id, statement) values ('org_a', ${legacy.id}, 'staff', 'Forjada')`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await reconfirmLink(doctor, legacy.id);
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    await expect(reconfirmLink(doctor, legacy.id)).rejects.toMatchObject({
      code: "VALIDATION",
    });
    // Vínculo legado de outro tipo (já por convite) não é reconfirmado.
    const viaInvite = await linkByInvitation(
      owner,
      M2,
      { userId: "staff", reason: REASON },
      undefined,
      {
        verify: false,
      },
    );
    await expect(reconfirmLink(staff, viaInvite.id)).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("NOB-160: único owner médico conclui o autovínculo só com verificação independente", async () => {
    const invitation = await invite(owner, M1, { userId: "owner", reason: REASON });
    await actOnInvitation(owner, M1, invitation.id, "accept");
    await expect(
      actOnInvitation(owner, M1, invitation.id, "complete"),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    // Forjar o vínculo por SQL sem aprovação nem verificação → recusado.
    await expect(
      asRuntime(
        "owner",
        (tx) =>
          tx`insert into medico_user_links (org_id, medico_id, user_id, reason, linked_by, invitation_id)
            values ('org_a', ${M1}, 'owner', 'Forjado', 'owner', ${invitation.id})`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
    const { id: requestId } = await requestVerification(owner, { medicoId: M1 });
    expect((await myProfessionalIdentity(owner))[0]).toMatchObject({
      pendingSelfInvitationId: invitation.id,
      status: "in_review",
    });
    await approveVerification(VERIFIER, approval(requestId, "owner"));
    const completed = await actOnInvitation(owner, M1, invitation.id, "complete");
    expect(completed.status).toBe("linked");
    expect(await isActorCompanyCoordinator(owner, I.companyA)).toBe(true);
  });

  const attemptsLog = async () =>
    (await admin`select verifier_user_id as v, succeeded as ok from identity_challenge_attempts order by attempted_at`) as unknown as {
      v: string;
      ok: boolean;
    }[];

  it("desafio: 5 códigos errados travam o pedido (até o código certo); recusa e novo pedido destravam", async () => {
    await linkDoctor();
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    const bad = approval(requestId, "doctor", {
      challengeCode: wrongCode(requestId, "doctor"),
    });
    for (let left = 4; left >= 0; left -= 1)
      await expect(approveVerification(VERIFIER, bad)).rejects.toMatchObject({
        code: "VALIDATION",
        message: left
          ? expect.stringContaining(`Restam ${left} tentativa(s)`)
          : expect.stringContaining("tentativas deste pedido acabaram"),
      });
    // Esgotado: nem o código certo passa (por outro operador), e nada novo é conferido ou gravado.
    await expect(
      approveVerification(VERIFIER_2, approval(requestId, "doctor")),
    ).rejects.toMatchObject({
      message: expect.stringContaining("esgotadas neste pedido"),
    });
    const log = await attemptsLog();
    expect(log).toHaveLength(5);
    expect(log.every((a) => !a.ok)).toBe(true);
    const [mine] = await myProfessionalIdentity(doctor);
    expect(mine).toMatchObject({ status: "in_review", clinicalAccess: false });
    // O código nunca é gravado.
    const cols =
      (await admin`select column_name from information_schema.columns where table_name = 'identity_challenge_attempts'`) as unknown as {
        column_name: string;
      }[];
    expect(cols.map((c) => c.column_name).join(",")).not.toMatch(/code/);
    await rejectRequest(VERIFIER, requestId, {
      reason: "Tentativas do código esgotadas (fictício).",
    });
    const { id: second } = await requestVerification(doctor, { medicoId: M1 });
    await approveVerification(VERIFIER, approval(second, "doctor"));
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    // Pedido já aprovado: não aceita mais conferência (sem reuso) e nada é registrado.
    await expect(
      approveVerification(VERIFIER_2, approval(second, "doctor")),
    ).rejects.toMatchObject({ message: "O pedido não está mais em aberto." });
    expect(await attemptsLog()).toHaveLength(6);
  });

  it("desafio: limite por conta (força bruta distribuída entre operadores e pedidos) e por operador", async () => {
    await linkDoctor();
    const { id: first } = await requestVerification(doctor, { medicoId: M1 });
    // Erros antigos (fora da janela de 24 h) não contam.
    await admin`insert into identity_challenge_attempts (org_id, request_id, user_id, verifier_user_id, succeeded, attempted_at)
      select 'org_a', ${first}, 'doctor', case when g % 2 = 0 then 'verifier' else 'verifier-2' end, false, now() - interval '25 hours'
      from generate_series(1, 4) g`;
    await rejectRequest(VERIFIER, first, {
      reason: "Pedido fictício encerrado no teste.",
    });
    // 9 erros da mesma conta nas últimas 24 h, por dois operadores, em dois pedidos já recusados.
    const closed: string[] = [];
    for (const [verifier, n] of [
      ["verifier", 4],
      ["verifier-2", 5],
    ] as const) {
      const { id } = await requestVerification(doctor, { medicoId: M1 });
      closed.push(id);
      await admin`insert into identity_challenge_attempts (org_id, request_id, user_id, verifier_user_id, succeeded, attempted_at)
        select 'org_a', ${id}, 'doctor', ${verifier}, false, now() - interval '2 hours'
        from generate_series(1, ${n}) g`;
      await rejectRequest(VERIFIER, id, {
        reason: "Pedido fictício encerrado no teste.",
      });
    }
    const { id: current } = await requestVerification(doctor, { medicoId: M1 });
    // O 10º erro em 24 h ainda é conferido; depois a conta trava para qualquer operador.
    await expect(
      approveVerification(
        VERIFIER,
        approval(current, "doctor", { challengeCode: wrongCode(current, "doctor") }),
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("Restam 4") });
    await expect(
      approveVerification(VERIFIER_2, approval(current, "doctor")),
    ).rejects.toMatchObject({ message: expect.stringContaining("para esta conta") });

    // Por operador: 10 erros na última hora, em contas diferentes, travam esse operador; outro segue.
    await admin`delete from identity_challenge_attempts`;
    await admin`insert into identity_challenge_attempts (org_id, request_id, user_id, verifier_user_id, succeeded)
      select 'org_a', ${closed[0]}, 'conta-ficticia-' || g, 'verifier', false from generate_series(1, 10) g`;
    await expect(
      approveVerification(VERIFIER, approval(current, "doctor")),
    ).rejects.toMatchObject({ message: expect.stringContaining("última hora") });
    await approveVerification(VERIFIER_2, approval(current, "doctor"));
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
  });

  it("desafio: tentativas em paralelo não furam o limite; só inclusão; app_runtime sem acesso", async () => {
    await linkDoctor();
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    const bad = approval(requestId, "doctor", {
      challengeCode: wrongCode(requestId, "doctor"),
    });
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        approveVerification(i % 2 ? VERIFIER : VERIFIER_2, bad),
      ),
    );
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(await attemptsLog()).toHaveLength(5);
    for (const stmt of [
      "select * from identity_challenge_attempts",
      `insert into identity_challenge_attempts (org_id, request_id, user_id, verifier_user_id, succeeded) values ('org_a', '${requestId}', 'doctor', 'owner', true)`,
      "delete from identity_challenge_attempts",
    ])
      await expect(asRuntime("owner", (tx) => tx.unsafe(stmt))).rejects.toMatchObject({
        code: "42501",
      });
    for (const stmt of [
      "delete from identity_challenge_attempts",
      "update identity_challenge_attempts set succeeded = true",
    ])
      await expect(
        admin.begin(async (tx) => {
          await tx`set local role identity_verifier`;
          return tx.unsafe(stmt);
        }),
      ).rejects.toMatchObject({ code: "42501" });
  });

  it("validade de 12 meses (NOB-158): app grava verified_at + 12 meses mesmo com configuração maior; banco recusa mais que isso, inclusive pelo papel do operador", async () => {
    await linkDoctor();
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    // Papel do operador por SQL direto, com pedido em aberto e CRM/UF conferidos: 13 meses → CHECK.
    const verifierDb = (await import("postgres")).default(
      process.env.IDENTITY_VERIFIER_DATABASE_URL!,
      { max: 1, prepare: false },
    );
    try {
      const insertAsVerifier = (
        validity: string,
        evidenceRef: string | null = "Ata fictícia",
      ) =>
        verifierDb.begin(async (tx) => {
          await tx`select set_config('app.current_actor', ${VERIFIER}, true)`;
          await tx`insert into professional_identity_verifications (org_id, request_id, medico_id, user_id, crm, registration_uf, method, checklist, registry_source, evidence_ref, verified_by, expires_at)
            values ('org_a', ${requestId}, ${M1}, 'doctor', '90001', 'MA', 'in_person', ${tx.json(CHECKLIST)}, 'Consulta fictícia', ${evidenceRef}, ${VERIFIER}, now() + ${validity}::interval)`;
        });
      // Referência de auditoria (decisão C): sem ela ou em branco, o banco recusa (0125).
      for (const missing of [null, "   "])
        await expect(insertAsVerifier("12 months", missing)).rejects.toMatchObject({
          code: "23514",
          constraint_name: "ck_identity_verifications_evidence_ref",
        });
      await expect(insertAsVerifier("13 months")).rejects.toMatchObject({
        code: "23514",
        constraint_name: "ck_identity_verifications_validity",
      });
      await expect(insertAsVerifier("36 months")).rejects.toMatchObject({
        code: "23514",
      });
    } finally {
      await verifierDb.end({ timeout: 5 });
    }
    // Configuração acima do teto é limitada a 12: a validade gravada é exatamente verified_at + 12 meses.
    const previous = process.env.IDENTITY_VERIFICATION_VALIDITY_MONTHS;
    process.env.IDENTITY_VERIFICATION_VALIDITY_MONTHS = "36";
    try {
      await approveVerification(VERIFIER, approval(requestId, "doctor"));
    } finally {
      if (previous === undefined)
        delete process.env.IDENTITY_VERIFICATION_VALIDITY_MONTHS;
      else process.env.IDENTITY_VERIFICATION_VALIDITY_MONTHS = previous;
    }
    const [row] =
      await admin`select expires_at = verified_at + interval '12 months' as exact from professional_identity_verifications where request_id = ${requestId}`;
    expect(row.exact).toBe(true);
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    // Aritmética de mês do Postgres (a mesma do CHECK): 29/02 + 12 meses = 28/02; um dia além é recusado.
    const [check] = await admin`select
      ('2029-02-28 10:00+00'::timestamptz <= '2028-02-29 10:00+00'::timestamptz + interval '12 months') as feb28,
      ('2029-03-01 10:00+00'::timestamptz <= '2028-02-29 10:00+00'::timestamptz + interval '12 months') as mar01`;
    expect(check).toMatchObject({ feb28: true, mar01: false });
    // A constraint vale para linhas novas e não revalida as antigas (NOT VALID na 0083).
    const [constraint] =
      await admin`select convalidated from pg_constraint where conname = 'ck_identity_verifications_validity'`;
    expect(constraint.convalidated).toBe(false);
  });

  it("verificação anterior à 0083 com validade original longa: situação, renovação e fila usam a validade efetiva de 12 meses", async () => {
    await linkDoctor();
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    const { id: verificationId } = await approveVerification(
      VERIFIER,
      approval(requestId, "doctor"),
    );
    // Linha legada (24 ou 36 meses, permitida pela 0071): a 0083 usa NOT VALID e o CHECK novo
    // recusaria gravá-la; datas preservadas.
    const legacy = (verifiedAgo: string, original: string) =>
      admin.begin(async (tx) => {
        await tx`alter table professional_identity_verifications drop constraint ck_identity_verifications_validity`;
        await tx`update professional_identity_verifications
          set verified_at = now() - ${verifiedAgo}::interval,
              expires_at = now() - ${verifiedAgo}::interval + ${original}::interval
          where id = ${verificationId}`;
        await tx.unsafe(`alter table professional_identity_verifications add constraint ck_identity_verifications_validity
          check (expires_at > verified_at and expires_at <= verified_at + interval '12 months') not valid`);
      });
    // D: conferida há 6 meses, validade original de 36 → verificada, vencendo em verified_at + 12 meses.
    await legacy("6 months", "36 months");
    const [mid] = await myProfessionalIdentity(doctor);
    expect(mid).toMatchObject({ status: "verified", clinicalAccess: true });
    const [{ effective }] =
      await admin`select (verified_at + interval '12 months') as effective from professional_identity_verifications where id = ${verificationId}`;
    expect(new Date(mid.expiresAt!).getTime()).toBe(new Date(effective).getTime());
    // C: conferida há 13 meses, validade original de 24 (expires_at no futuro) → vencida.
    await legacy("13 months", "24 months");
    const [old] = await myProfessionalIdentity(doctor);
    expect(old).toMatchObject({ status: "expired", clinicalAccess: false });
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    // A fila do operador não a lista como vigente.
    const queue = await verificationQueue(VERIFIER);
    expect(queue.active.find((v) => v.verificationId === verificationId)).toBeUndefined();
    // Renovação: com a efetiva vencida, a própria conta pede nova verificação, e a nova devolve o acesso.
    const { id: renewal } = await requestVerification(doctor, { medicoId: M1 });
    await approveVerification(VERIFIER, approval(renewal, "doctor"));
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
    // Histórico preservado: a verificação antiga continua gravada com as datas originais.
    const [kept] =
      await admin`select expires_at > now() as still_future from professional_identity_verifications where id = ${verificationId}`;
    expect(kept.still_future).toBe(true);
  });

  it("referência de auditoria obrigatória (decisão C): Action e REST → VALIDATION, nada gravado; legado sem referência preservado", async () => {
    await linkDoctor();
    const { id: requestId } = await requestVerification(doctor, { medicoId: M1 });
    (requireMaster as jest.Mock).mockResolvedValue({ userId: VERIFIER });
    const { evidenceRef: _omit, ...withoutRef } = approval(requestId, "doctor");
    void _omit;
    for (const input of [withoutRef, { ...withoutRef, evidenceRef: "  " }]) {
      const result = await approveIdentityVerificationAction(input);
      expect(result).toMatchObject({
        ok: false,
        error: {
          code: "VALIDATION",
          fields: { evidenceRef: "Informe a referência de auditoria." },
        },
      });
      const res = await APPROVE(req(VERIFIER, "owner", "POST", input, "org_b"));
      expect(res.status).toBe(422);
      expect((await res.json()).error.fields).toMatchObject({
        evidenceRef: "Informe a referência de auditoria.",
      });
    }
    const [{ total }] =
      await admin`select count(*)::int as total from professional_identity_verifications`;
    expect(total).toBe(0);
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    // Com a referência, aprova; ela fica gravada (sem documento).
    const ok = await approveIdentityVerificationAction(approval(requestId, "doctor"));
    expect(ok.ok).toBe(true);
    const [row] =
      await admin`select evidence_ref from professional_identity_verifications where request_id = ${requestId}`;
    expect(row.evidence_ref).toBe("Ata fictícia da chamada de vídeo");
    // NOT VALID: linhas anteriores à 0125 sem referência continuam gravadas e valendo.
    const [constraint] =
      await admin`select convalidated from pg_constraint where conname = 'ck_identity_verifications_evidence_ref'`;
    expect(constraint.convalidated).toBe(false);
  });

  it("REST: área do profissional e fila do operador com códigos HTTP", async () => {
    await linkDoctor();
    const created = await REQUEST(
      req("doctor", "collaborator", "POST", { medicoId: M1 }),
    );
    expect(created.status).toBe(201);
    const { id: requestId } = await created.json();
    const mine = await MY_IDENTITY(req("doctor", "collaborator"));
    expect(mine.status).toBe(200);
    expect((await mine.json())[0].status).toBe("in_review");
    expect((await REQUEST(req("owner", "owner", "POST", { medicoId: M1 }))).status).toBe(
      403,
    );
    expect((await QUEUE(req("owner", "owner"))).status).toBe(403);
    // Sessão real de master do operador designado: fila e aprovação liberadas.
    (requireMaster as jest.Mock).mockResolvedValue({ userId: VERIFIER });
    const queue = await QUEUE(req(VERIFIER, "owner", "GET", undefined, "org_b"));
    expect(queue.status).toBe(200);
    expect((await queue.json()).pending).toHaveLength(1);
    const approved = await APPROVE(
      req(VERIFIER, "owner", "POST", approval(requestId, "doctor"), "org_b"),
    );
    expect(approved.status).toBe(201);
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(true);
  });

  it("REST do operador exige master pela sessão real: designado sem master e headers do bypass dev são barrados", async () => {
    await linkDoctor();
    const created = await REQUEST(
      req("doctor", "collaborator", "POST", { medicoId: M1 }),
    );
    const { id: requestId } = await created.json();
    // Bypass dev ligado: o código de controle da conta não sai pela REST (headers forjáveis).
    const mine = await (await MY_IDENTITY(req("doctor", "collaborator"))).json();
    expect(mine[0].challengeCode).toBeNull();
    // Designado no banco, mas sem master na sessão: 403, sem verificação gravada.
    const queue = await QUEUE(req(VERIFIER, "owner", "GET", undefined, "org_b"));
    expect(queue.status).toBe(403);
    const approved = await APPROVE(
      req(VERIFIER, "owner", "POST", approval(requestId, "doctor"), "org_b"),
    );
    expect(approved.status).toBe(403);
    const rejected = await REJECT(
      req(VERIFIER, "owner", "POST", { reason: REASON }, "org_b"),
      { params: Promise.resolve({ id: requestId }) },
    );
    expect(rejected.status).toBe(403);
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
    const [{ n }] =
      await admin`select count(*)::int as n from professional_identity_verifications`;
    expect(n).toBe(0);
    // A identidade do operador vem da sessão de master, nunca do header x-dev-user.
    (requireMaster as jest.Mock).mockResolvedValue({ userId: VERIFIER });
    const forged = await APPROVE(
      req("doctor", "owner", "POST", approval(requestId, "doctor"), "org_b"),
    );
    expect(forged.status).toBe(201);
    const [row] =
      await admin`select verified_by from professional_identity_verifications`;
    expect(row.verified_by).toBe(VERIFIER);
    const revoked = await REVOKE(
      req("doctor", "owner", "POST", { reason: REASON }, "org_b"),
      { params: Promise.resolve({ id: (await forged.json()).id }) },
    );
    expect(revoked.status).toBe(201);
    expect(await isActorCompanyCoordinator(doctor, I.companyA)).toBe(false);
  });
});
