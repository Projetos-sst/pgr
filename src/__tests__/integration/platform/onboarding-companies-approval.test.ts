/**
 * F8 · P4 (revisão, P1 e P2-2) — a P10a da Trilha segue o MESMO critério do gate da assinatura:
 * PGR aprovado e depois editado mostra "Aprovação desatualizada" (nunca "Concluído" com
 * "Pedir assinatura" liberado); a lista, que não confere a versão, nunca conclui a aprovação;
 * parecer rejeitado deixa a ação com o elaborador. Eventos de aprovação reais, contra Postgres
 * efêmero, pelo papel de runtime. Dados fictícios.
 */
import type postgres from "postgres";

jest.mock("@/shared/db/env", () => ({
  getDatabaseUrl: () => process.env.INTEGRATION_APP_RUNTIME_URL,
}));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/shared/integrations/storage/company-logo-storage", () => ({
  downloadCompanyLogo: jest.fn().mockResolvedValue(null),
}));

import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { runAsActor } from "@/shared/db/session-actor";
import type { TrailTrackView } from "@/shared/domains/platform/trail-tracks";
import {
  assignDocumentReviewer,
  decideDocumentApproval,
  getDocumentApproval,
  requireDocumentReview,
} from "@/shared/server/pgr/document-approval-core";
import { createPgrSignature } from "@/shared/server/pgr/pgr-signature-core";
import {
  getCompanyTrail,
  listTrailCompanies,
} from "@/shared/server/platform/onboarding-core";

import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const member = (userId: string, role = "collaborator"): TenantContext => ({
  tenantId: "org_a",
  userId,
  role,
  plan: "free",
});
const OWNER = member("owner", "owner");
const AUTHOR = member("author");
const REVIEWER = member("reviewer");

const as = <T>(c: TenantContext, fn: (c: TenantContext) => Promise<T>) =>
  runAsActor(c.userId, () => fn(c));
const pgrStep = (tracks: TrailTrackView[], key: string) =>
  tracks.find((t) => t.key === "pgr")!.steps.find((s) => s.key === key);
const detail = async (c: TenantContext) =>
  (await as(c, (cx) => getCompanyTrail(cx, I.companyA))).tracks;
const listed = async (c: TenantContext) => {
  const page = await as(c, (cx) => listTrailCompanies(cx));
  return page.rows
    .find((r) => r.companyId === I.companyA)!
    .tracks.find((t) => t.key === "pgr")!;
};

async function decide(verdict: "approved" | "rejected") {
  const view = await getDocumentApproval(REVIEWER, I.pgrA);
  return decideDocumentApproval(REVIEWER, I.pgrA, {
    assignmentId: view.assignmentId!,
    snapshotSha256: view.version.snapshotSha256,
    verdict,
    ...(verdict === "rejected" ? { reason: "Apontamento fictício" } : {}),
  });
}

(shouldRun ? describe : describe.skip)("Trilha — aprovação do revisor (P10a)", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await admin`set client_min_messages=warning`;
    await applyMigrations(admin);
  });
  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });
  beforeEach(async () => {
    await seedPgrBase(admin);
    await admin.unsafe(`
      insert into users (id,email) values ('owner','owner@example.test'),
        ('author','author@example.test'), ('reviewer','reviewer@example.test');
      insert into org_memberships (org_id,user_id,role) values ('org_a','owner','owner'),
        ('org_a','author','collaborator'), ('org_a','reviewer','org:member');
      update pgr set created_by='author', responsible='Profissional fictício',
        issued_at='2026-01-01', valid_until='2027-01-01' where id='${I.pgrA}';
    `);
    await requireDocumentReview(OWNER, I.pgrA, { reason: "Revisão fictícia" });
    await assignDocumentReviewer(OWNER, I.pgrA, {
      reviewerUserId: "reviewer",
      reviewer: {
        fullName: "Revisora Fictícia",
        profession: "Engenheira de segurança do trabalho",
        registration: {
          kind: "registered",
          council: "CREA",
          number: "123",
          region: "SP",
        },
      },
      reason: "Designação fictícia",
    });
  });

  it("aprovação em dia: concluída no detalhe e a assinatura liberada", async () => {
    await decide("approved");
    const tracks = await detail(OWNER);
    expect(pgrStep(tracks, "pgr.ges_linked")?.status).toBe("done");
    expect(pgrStep(tracks, "pgr.approval")?.status).toBe("done");
    expect(pgrStep(tracks, "pgr.signed")?.status).toBe("todo");
  });

  it("aprovado e depois editado: 'Aprovação desatualizada', com o revisor agindo; assinatura não liberada", async () => {
    await decide("approved");
    await admin`update risks set description='Alteração relevante' where id=${I.riskA}`;
    // O gate da assinatura recusa: a Trilha não pode oferecer "Pedir assinatura".
    await expect(createPgrSignature(OWNER, I.pgrA, {})).rejects.toMatchObject({
      code: "VALIDATION",
    });
    const owner = await detail(OWNER);
    expect(pgrStep(owner, "pgr.approval")).toMatchObject({
      status: "waiting",
      actor: "reviewer",
      cta: null,
    });
    expect(pgrStep(owner, "pgr.approval")?.description).toMatch(
      /Aprovação desatualizada\. Peça nova aprovação/,
    );
    expect(pgrStep(owner, "pgr.signed")).toMatchObject({ status: "blocked", cta: null });
    expect(pgrStep(await detail(REVIEWER), "pgr.approval")).toMatchObject({
      status: "todo",
      cta: { href: `/pgr/${I.pgrA}/reviews`, label: "Registrar novo parecer" },
    });
    // Novo parecer sobre a versão atual: volta a concluir.
    await decide("approved");
    expect(pgrStep(await detail(OWNER), "pgr.approval")?.status).toBe("done");
  });

  it("lista (sem conferir a versão): parecer favorável nunca conclui nem libera a assinatura", async () => {
    await decide("approved");
    const pgr = await listed(OWNER);
    expect(pgr.summary?.allDone).toBe(false);
    expect(pgr.next?.key).not.toBe("pgr.signed");
    expect(pgr.next?.status).not.toBe("todo");
  });

  it("parecer rejeitado: o elaborador corrige o PGR; o revisor aguarda", async () => {
    await decide("rejected");
    expect(pgrStep(await detail(AUTHOR), "pgr.approval")).toMatchObject({
      status: "todo",
      actor: "author",
      cta: { href: `/pgr/${I.pgrA}`, label: "Corrigir o PGR" },
    });
    expect(pgrStep(await detail(REVIEWER), "pgr.approval")).toMatchObject({
      status: "waiting",
      reason: "Aguardando o elaborador do PGR",
      cta: null,
    });
  });
});
