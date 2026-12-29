import type postgres from "postgres";
import { NextRequest } from "next/server";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/server/platform/member-names", () => ({
  REMOVED_MEMBER_LABEL: "usuário removido da equipe",
  memberNamesById: jest.fn(async () => new Map([["owner", "Pessoa Fictícia"]])),
}));
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator"]),
  requireOfficeStaff: jest.fn(),
}));

import { requireOfficeStaff } from "@/shared/auth/require-office-staff";
import { GET, POST } from "@/app/api/v1/companies/[id]/pgr-exemption/route";
import { POST as REVOKE } from "@/app/api/v1/companies/[id]/pgr-exemption/revocations/route";
import { GET as HISTORY } from "@/app/api/v1/companies/[id]/pgr-exemption/history/route";
import {
  declarePgrExemptionAction,
  getPgrExemptionScreenAction,
  listPgrExemptionHistoryAction,
  revokePgrExemptionAction,
} from "@/shared/server/actions/pgr/pgr-exemption";
import { getPgrReadinessAction } from "@/shared/server/actions/pgr/pgr-readiness";

import { adminClient, applyMigrations } from "../_helpers/db";
import { seedPgrBase, PGR_IDS as I } from "../_helpers/pgr-seed";

const enabled =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const mockedGate = requireOfficeStaff as jest.MockedFunction<typeof requireOfficeStaff>;

type Actor = {
  tenantId: string;
  userId: string;
  role: "owner" | "collaborator" | "client";
};
const owner: Actor = { tenantId: "org_a", userId: "owner", role: "owner" };
const staff: Actor = { tenantId: "org_a", userId: "staff", role: "collaborator" };
const ownerB: Actor = { tenantId: "org_b", userId: "owner-b", role: "owner" };

const DECLARATION = {
  companySize: "me",
  sizeEvidence: "Enquadramento fictício no Simples Nacional",
  digitalDeclarationOn: "2026-03-01",
  digitalDeclarationReference: "Protocolo fictício 123",
};

const req = (actor: Actor, method = "GET", body?: unknown) =>
  new NextRequest("http://localhost/api/v1/companies/x/pgr-exemption", {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-dev-tenant": actor.tenantId,
      "x-dev-user": actor.userId,
      "x-dev-role": actor.role,
    },
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

(enabled ? describe : describe.skip)("dispensa do PGR (NR-01 1.8.4)", () => {
  let admin: ReturnType<typeof postgres>;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
  });

  afterAll(async () => {
    process.env = originalEnv;
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await seedPgrBase(admin);
    await admin`insert into users (id,email) values ('owner','o@example.test'),('staff','s@example.test'),('owner-b','ob@example.test')`;
    await admin`insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),('org_a','staff','collaborator'),('org_b','owner-b','owner')`;
    await admin`update companies set risk_grade = 1 where id = ${I.companyA}`;
    await admin`update risks set agent_type = 'ergonomic', description = 'Postura sentada' where id = ${I.riskA}`;
    process.env.APP_ENV = "local";
    process.env.DEV_API_AUTH_BYPASS = "true";
    mockedGate.mockReset();
    mockedGate.mockResolvedValue({ ...owner, plan: "free" });
  });

  const events = () =>
    admin<{ kind: string; declared_by: string; risk_grade_snapshot: number | null }[]>`
      select kind::text, declared_by, risk_grade_snapshot from public.company_pgr_exemption_declarations order by declared_at, id`;

  it("owner declara (201) com autoria e grau; GET mostra a dispensa em vigor com as 4 condições", async () => {
    const before = await (await GET(req(staff), params(I.companyA))).json();
    expect(before.status).toBe("none");
    expect(before.reference).toBe("NR-01 1.8.4");
    expect(
      before.conditions.map((c: { key: string; met: boolean }) => [c.key, c.met]),
    ).toEqual([
      ["size", false],
      ["risk_grade", true],
      ["digital_declaration", false],
      ["exposures", true],
    ]);

    const res = await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      kind: "declared",
      companySize: "me",
      riskGradeSnapshot: 1,
      declaredBy: "owner",
    });
    const view = await (await GET(req(staff), params(I.companyA))).json();
    expect(view).toMatchObject({ status: "in_force", declared: true });
    expect(view.history).toHaveLength(1);
  });

  it("revoga (201) e o histórico é só de inclusão, do mais novo ao mais antigo", async () => {
    await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    const revoked = await REVOKE(
      req(owner, "POST", {
        reason: "A empresa passou a ter atividade de grau de risco 3.",
      }),
      params(I.companyA),
    );
    expect(revoked.status).toBe(201);
    expect(await revoked.json()).toMatchObject({ kind: "revoked", declaredBy: "owner" });
    const history = await (await HISTORY(req(staff), params(I.companyA))).json();
    expect(history.map((e: { kind: string }) => e.kind)).toEqual(["revoked", "declared"]);
    expect((await GET(req(staff), params(I.companyA)).then((r) => r.json())).status).toBe(
      "revoked",
    );
    expect(await events()).toHaveLength(2);
  });

  it("não revoga o que não está declarado (422)", async () => {
    const res = await REVOKE(
      req(owner, "POST", { reason: "Revogação sem declaração prévia." }),
      params(I.companyA),
    );
    expect(res.status).toBe(422);
    expect(await events()).toHaveLength(0);
  });

  it("condição falha com risco químico (422 com a lista) e nada é gravado", async () => {
    await admin`update risks set agent_type = 'chemical', description = 'Poeira' where id = ${I.riskA}`;
    const res = await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toContain("risco químico no GES GES A");
    expect(await events()).toHaveLength(0);
  });

  it("versão anterior do GES não conta: o risco químico retirado na versão nova não impede a declaração", async () => {
    const versionId = "11111111-1111-4111-8111-1111111111c9";
    await admin`update risks set agent_type = 'chemical', description = 'Poeira' where id = ${I.riskA}`;
    await admin`insert into ges (id, org_id, company_id, work_unit_id, name, previous_version_id, lineage_id, version_number)
      select ${versionId}, org_id, company_id, work_unit_id, name, id, id, 2 from ges where id = ${I.gesA}`;
    await admin`update pgr_ges set ges_id = ${versionId} where ges_id = ${I.gesA}`;
    const res = await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect(res.status).toBe(201);
  });

  it("condição falha com grau de risco 3, com MEI e com data futura (422)", async () => {
    await admin`update companies set risk_grade = 3 where id = ${I.companyA}`;
    const grade = await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect(grade.status).toBe(422);
    expect((await grade.json()).error.message).toContain("grau de risco 3");
    await admin`update companies set risk_grade = 2 where id = ${I.companyA}`;
    expect(
      (
        await POST(
          req(owner, "POST", { ...DECLARATION, companySize: "mei" }),
          params(I.companyA),
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await POST(
          req(owner, "POST", { ...DECLARATION, digitalDeclarationOn: "2999-01-01" }),
          params(I.companyA),
        )
      ).status,
    ).toBe(422);
    expect(await events()).toHaveLength(0);
  });

  it("psicossocial, ergonômico e acidente não impedem a declaração", async () => {
    await admin`insert into risks (id, org_id, ges_id, agent_type, description) values
      ('11111111-1111-4111-8111-1111111111c1','org_a',${I.gesA},'psychosocial','Ritmo'),
      ('11111111-1111-4111-8111-1111111111c2','org_a',${I.gesA},'accident','Queda')`;
    const res = await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect(res.status).toBe(201);
  });

  it("colaborador e cliente: 403 antes de conferir; leitura do colaborador liberada", async () => {
    expect((await POST(req(staff, "POST", DECLARATION), params(I.companyA))).status).toBe(
      403,
    );
    expect((await POST(req(staff, "POST", {}), params(I.companyA))).status).toBe(403);
    expect(
      (await REVOKE(req(staff, "POST", { reason: "curto" }), params(I.companyA))).status,
    ).toBe(403);
    const client: Actor = { ...owner, role: "client" };
    expect(
      (await POST(req(client, "POST", DECLARATION), params(I.companyA))).status,
    ).toBe(403);
    expect((await GET(req(client), params(I.companyA))).status).toBe(403);
    expect((await GET(req(staff), params(I.companyA))).status).toBe(200);
    expect(await events()).toHaveLength(0);
  });

  it("isolamento entre tenants: 404 para a empresa de outro escritório", async () => {
    await POST(req(owner, "POST", DECLARATION), params(I.companyA));
    expect((await GET(req(ownerB), params(I.companyA))).status).toBe(404);
    expect(
      (await POST(req(ownerB, "POST", DECLARATION), params(I.companyA))).status,
    ).toBe(404);
    expect(
      (
        await REVOKE(
          req(ownerB, "POST", { reason: "Tentativa fictícia longa." }),
          params(I.companyA),
        )
      ).status,
    ).toBe(404);
    expect((await HISTORY(req(ownerB), params(I.companyA))).status).toBe(404);
  });

  it("Server Actions: declarar, ler, histórico e revogar", async () => {
    expect(await declarePgrExemptionAction(I.companyA, DECLARATION)).toMatchObject({
      ok: true,
      data: { kind: "declared", declaredBy: "owner" },
    });
    expect(await getPgrExemptionScreenAction(I.companyA)).toMatchObject({
      ok: true,
      data: {
        status: "in_force",
        history: [{ declaredBy: "owner", declaredByName: "Pessoa Fictícia" }],
      },
    });
    expect(
      await revokePgrExemptionAction(I.companyA, {
        reason: "Mudança fictícia de atividade.",
      }),
    ).toMatchObject({ ok: true, data: { kind: "revoked" } });
    const history = await listPgrExemptionHistoryAction(I.companyA);
    expect(history.ok && history.data.map((e) => e.kind)).toEqual([
      "revoked",
      "declared",
    ]);

    mockedGate.mockResolvedValue({ ...staff, plan: "free" });
    expect(await declarePgrExemptionAction(I.companyA, DECLARATION)).toMatchObject({
      ok: false,
      error: { code: "FORBIDDEN" },
    });
  });

  describe("Conferência do PGR", () => {
    const readiness = async () => {
      const result = await getPgrReadinessAction(I.pgrA);
      expect(result.ok).toBe(true);
      return result.ok ? result.data : { issues: [], blockingCount: -1 };
    };

    it("com a dispensa vigente há só um aviso; a pendência psicossocial continua bloqueando", async () => {
      const before = await readiness();
      expect(before.issues.map((i) => i.code)).not.toContain("pgr_exemption_declared");
      await declarePgrExemptionAction(I.companyA, DECLARATION);
      const after = await readiness();
      expect(after.issues.find((i) => i.code === "pgr_exemption_declared")).toMatchObject(
        {
          severity: "warning",
          message:
            "A empresa declarou dispensa do PGR (NR-01 1.8.4). O PGR pode ser mantido e a avaliação psicossocial de cada GES continua obrigatória.",
        },
      );
      expect(after.issues.map((i) => i.code)).toContain(
        "psychosocial_evaluation_missing",
      );
      expect(after.blockingCount).toBe(before.blockingCount);
    });

    it("depois da revogação o aviso some", async () => {
      await declarePgrExemptionAction(I.companyA, DECLARATION);
      await revokePgrExemptionAction(I.companyA, {
        reason: "Mudança fictícia de atividade.",
      });
      expect((await readiness()).issues.map((i) => i.code)).not.toContain(
        "pgr_exemption_declared",
      );
    });

    it("se uma condição mudar (risco químico depois), o aviso deixa de valer", async () => {
      await declarePgrExemptionAction(I.companyA, DECLARATION);
      await admin`update risks set agent_type = 'chemical' where id = ${I.riskA}`;
      expect((await readiness()).issues.map((i) => i.code)).not.toContain(
        "pgr_exemption_declared",
      );
    });
  });
});
