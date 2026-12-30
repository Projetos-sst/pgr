/**
 * P2-G (auditoria final, 29/12): a Trilha da empresa conhece a dispensa do PGR (NR-01 1.8.4),
 * contra Postgres efêmero pelo papel de runtime. Com a dispensa em vigor, as etapas do documento
 * PGR "não se aplicam" (nem pendentes, nem "PGR publicado"); só declarada com condição mudada, ou
 * revogada, nada se dispensa. A lista de empresas e o detalhe concordam. Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { runAsActor } from "@/shared/db/session-actor";
import {
  PGR_EXEMPT_REASON,
  type TrailTrackView,
} from "@/shared/domains/platform/trail-tracks";
import {
  getCompanyTrail,
  listTrailCompanies,
} from "@/shared/server/platform/onboarding-core";

import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const OWNER: TenantContext = {
  userId: "owner",
  tenantId: "org_a",
  role: "owner",
  plan: "pro",
};

const as = <T>(fn: (c: TenantContext) => Promise<T>) =>
  runAsActor(OWNER.userId, () => fn(OWNER));

const pgrTrack = (tracks: TrailTrackView[]) => tracks.find((t) => t.key === "pgr")!;
const step = (tracks: TrailTrackView[], key: string) =>
  pgrTrack(tracks).steps.find((s) => s.key === key);

(shouldRun ? describe : describe.skip)("Trilha × dispensa do PGR", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages = warning`;
    await applyMigrations(admin);
  });

  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  beforeEach(async () => {
    await seedPgrBase(admin);
    await admin`insert into users (id, email) values ('owner', 'o@example.test')
      on conflict do nothing`;
    await admin`insert into org_memberships (org_id, user_id, role)
      values ('org_a', 'owner', 'owner') on conflict do nothing`;
    // Empresa A enquadrável: grau 1 e só risco ergonômico no GES. O PGR base é rascunho com GES
    // vinculado (não assinado nem publicado).
    await admin`update companies set risk_grade = 1 where id = ${I.companyA}`;
    await admin`update risks set agent_type = 'ergonomic', description = 'Postura sentada'
      where id = ${I.riskA}`;
  });

  const declare = () => admin`
    insert into company_pgr_exemption_declarations
      (org_id, company_id, kind, company_size, size_evidence, digital_declaration_on,
       risk_grade_snapshot, declared_by, declared_at)
    values ('org_a', ${I.companyA}, 'declared', 'me', 'Enquadramento fictício',
            '2026-03-01', 1, 'owner', now() - interval '1 minute')`;

  it("sem dispensa: assinar o PGR fica a fazer e a trilha não conclui", async () => {
    const trail = await as((c) => getCompanyTrail(c, I.companyA));
    expect(step(trail.tracks, "pgr.signed")?.status).toBe("todo");
    expect(step(trail.tracks, "pgr.published")?.status).toBe("blocked");
    expect(pgrTrack(trail.tracks).summary?.allDone).toBe(false);
  });

  it("dispensa em vigor: etapas do documento não se aplicam; o feito continua feito; lista e detalhe concordam", async () => {
    await declare();
    const trail = await as((c) => getCompanyTrail(c, I.companyA));
    for (const key of ["pgr.signed", "pgr.published"])
      expect(step(trail.tracks, key)).toMatchObject({
        status: "not_applicable",
        reason: PGR_EXEMPT_REASON,
        cta: null,
      });
    expect(step(trail.tracks, "pgr.draft")?.status).toBe("done");
    expect(step(trail.tracks, "pgr.ges_linked")?.status).toBe("done");
    expect(pgrTrack(trail.tracks).summary?.allDone).toBe(true);
    expect(pgrTrack(trail.tracks).next).toBeNull();
    // O hub não declara o PGR disponível por causa da dispensa.
    expect(trail.documents.pgr?.state).not.toBe("available");

    const page = await as((c) => listTrailCompanies(c));
    const row = page.rows.find((r) => r.companyId === I.companyA)!;
    expect(row.tracks.find((t) => t.key === "pgr")?.summary?.allDone).toBe(true);
  });

  it("declarada, mas a condição mudou (risco físico no GES): nada se dispensa", async () => {
    await declare();
    await admin`update risks set agent_type = 'physical' where id = ${I.riskA}`;
    const trail = await as((c) => getCompanyTrail(c, I.companyA));
    expect(step(trail.tracks, "pgr.signed")?.status).toBe("todo");
    expect(pgrTrack(trail.tracks).summary?.allDone).toBe(false);
  });

  it("dispensa revogada: volta a ser pendente", async () => {
    await declare();
    await admin`
      insert into company_pgr_exemption_declarations
        (org_id, company_id, kind, reason, declared_by)
      values ('org_a', ${I.companyA}, 'revoked', 'Empresa passou a grau de risco 3.', 'owner')`;
    const trail = await as((c) => getCompanyTrail(c, I.companyA));
    expect(step(trail.tracks, "pgr.signed")?.status).toBe("todo");
  });
});
