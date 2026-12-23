/**
 * F8 · P5 — hub da empresa (`/companies/[id]`) contra Postgres efêmero, pelo papel de runtime:
 * outro tenant e fora do escopo → `notFound()`/`NOT_FOUND`; colaborador só vê as seções da área
 * dele; empresa sem módulo não tem links nem estado de documento; o estado do PGR e do PCMSO vem
 * dos fatos (rascunho, pedido aberto, assinado, publicado; prévia, assinado vigente); a falha do
 * PCMSO fica isolada; o hub faz UMA transação e um número constante de consultas. Dados fictícios.
 */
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

const mockStaff = jest.fn();
jest.mock("@/shared/auth/require-office-staff", () => ({
  OFFICE_STAFF_ROLES: new Set(["owner", "collaborator", "org:admin", "org:member"]),
  requireOfficeStaff: () => mockStaff(),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: () => mockStaff(),
}));
jest.mock("next/navigation", () => ({
  ...jest.requireActual("next/navigation"),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import CompanyHubPage from "@/app/(protected)/companies/[id]/(hub)/page";
import type { TenantContext } from "@/shared/auth/require-tenant-context";
import { runAsActor } from "@/shared/db/session-actor";
import {
  companyHubSections,
  hubSectionVisibility,
  trackStatesOf,
} from "@/shared/domains/platform/company-hub";
import { NotFoundError } from "@/shared/errors/not-found-error";
import { getCompanyTrailAction } from "@/shared/server/actions/platform/onboarding";
import {
  getCompanyTrail,
  type CompanyTrail,
} from "@/shared/server/platform/onboarding-core";

import { ACCESS_IDS as X, seedAccessScopeFixtures } from "../_helpers/access-scope-seed";
import { adminClient, applyMigrations } from "../_helpers/db";
import { PGR_IDS as I, seedPgrBase } from "../_helpers/pgr-seed";

const shouldRun =
  !!process.env.INTEGRATION_APP_RUNTIME_URL && !!process.env.INTEGRATION_DATABASE_URL;

const COMPANY_NO_MODULE = "55555555-5555-4555-8555-555555555555";
const PLAN = "55555555-5555-4555-8555-5555555555a1";
const PREVIEW = "55555555-5555-4555-8555-5555555555a2";
const HASH = "a".repeat(64);

function ctx(userId: string, role: string, tenantId = "org_a"): TenantContext {
  return { userId, tenantId, role, plan: "pro" };
}
const OWNER = ctx(X.owner, "owner");
const SCOPED = ctx(X.scoped, "collaborator");
const HEALTH = ctx(X.healthOnly, "collaborator");

const trailAs = (c: TenantContext, companyId: string) =>
  runAsActor(c.userId, () => getCompanyTrail(c, companyId));

/** Seções do hub que aparecem (com links) para a trilha dada. */
const visibleSections = (trail: CompanyTrail) => {
  const states = trackStatesOf(trail.tracks);
  return companyHubSections
    .filter((section) => hubSectionVisibility(section, states) === "visible")
    .map((section) => section.key);
};

async function hubPage(c: TenantContext, id: string) {
  mockStaff.mockResolvedValue(c);
  return runAsActor(c.userId, () => CompanyHubPage({ params: Promise.resolve({ id }) }));
}

(shouldRun ? describe : describe.skip)("Hub da empresa", () => {
  let admin: ReturnType<typeof postgres>;

  beforeAll(async () => {
    admin = adminClient();
    await applyMigrations(admin);
    await seedPgrBase(admin);
    await seedAccessScopeFixtures(admin);
    await admin`insert into member_access_scopes
      (org_id, user_id, company_id, work_unit_id, area, granted_by) values
      ('org_a', ${X.scoped}, ${I.companyA}, null, 'safety', ${X.owner}),
      ('org_a', ${X.healthOnly}, ${I.companyA}, null, 'health', ${X.owner})`;
    await admin`insert into companies (id, org_id, cnpj, razao_social)
      values (${COMPANY_NO_MODULE}, 'org_a', '55666777000188', 'Hub Sem Servico Ltda')`;
  });

  afterAll(async () => {
    await admin?.end({ timeout: 5 });
  });

  beforeEach(() => mockStaff.mockResolvedValue(OWNER));

  it("outro tenant → NOT_FOUND na leitura e notFound() na página", async () => {
    await expect(trailAs(OWNER, I.companyB)).rejects.toBeInstanceOf(NotFoundError);
    expect(await getCompanyTrailAction(I.companyB)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
    await expect(hubPage(OWNER, I.companyB)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(hubPage(OWNER, "nao-e-uuid")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("colaborador fora do escopo da empresa → notFound()", async () => {
    await expect(trailAs(SCOPED, X.companyA2)).rejects.toBeInstanceOf(NotFoundError);
    await expect(hubPage(SCOPED, X.companyA2)).rejects.toThrow("NEXT_NOT_FOUND");
    // A empresa do escopo abre.
    await expect(hubPage(SCOPED, I.companyA)).resolves.toBeTruthy();
  });

  it("colaborador só da Segurança: sem Medicina (nem seção nem PCMSO)", async () => {
    const a = await trailAs(SCOPED, I.companyA);
    expect(visibleSections(a)).toEqual(["registry", "pgr"]);
    expect(a.documents.pcmso).toBeNull();
    expect(a.documents.pgr).not.toBeNull();
  });

  it("colaborador só da Saúde: sem PGR (nem seção nem documento)", async () => {
    const a = await trailAs(HEALTH, I.companyA);
    expect(visibleSections(a)).toEqual([
      "registry",
      "medicine",
      "medicine_exams",
      "medicine_schedules",
      "medicine_workers",
    ]);
    expect(a.documents.pgr).toBeNull();
    expect(a.documents.pcmso?.state).toBe("none");
  });

  it("empresa sem módulo: só os cadastros, sem estado de documento", async () => {
    const c = await trailAs(OWNER, COMPANY_NO_MODULE);
    expect(visibleSections(c)).toEqual(["registry"]);
    expect(c.documents).toEqual({ pgr: null, pcmso: null });
  });

  it("estado do PGR: rascunho → pedido aberto → assinado → publicado", async () => {
    expect((await trailAs(OWNER, X.companyA2)).documents.pgr?.state).toBe("draft");
    await admin`insert into signature_requests
      (org_id, target_type, target_id, token_hash, payload, status, expires_at)
      values ('org_a', 'pgr', ${X.pgrA2}, 'p5-hash-expired', '{}'::jsonb, 'pending',
              now() - interval '1 day')`;
    // Pedido expirado não é "aguardando assinatura".
    expect((await trailAs(OWNER, X.companyA2)).documents.pgr?.state).toBe("draft");
    await admin`insert into signature_requests
      (org_id, target_type, target_id, token_hash, payload, status, expires_at)
      values ('org_a', 'pgr', ${X.pgrA2}, 'p5-hash-open', '{}'::jsonb, 'pending',
              now() + interval '1 day')`;
    expect((await trailAs(OWNER, X.companyA2)).documents.pgr?.state).toBe(
      "awaiting_signature",
    );
    await admin`update signature_requests set status = 'signed', used_at = now()
      where token_hash = 'p5-hash-open'`;
    expect((await trailAs(OWNER, X.companyA2)).documents.pgr?.state).toBe("signed");
    await admin`update pgr set published_at = now() where id = ${X.pgrA2}`;
    try {
      expect((await trailAs(OWNER, X.companyA2)).documents.pgr?.state).toBe("available");
    } finally {
      await admin`update pgr set published_at = null where id = ${X.pgrA2}`;
    }
  });

  it("estado do PCMSO: nada → prévia → assinado vigente; outra empresa não conta", async () => {
    expect((await trailAs(OWNER, X.companyA2)).documents.pcmso?.state).toBe("none");
    await admin`insert into medical_exam_plans
      (id, org_id, company_id, version, based_on, rules_version, catalog_version, prepared_by)
      values (${PLAN}, 'org_a', ${X.companyA2}, 1, '{}'::jsonb, 'v1', 'v1', ${X.owner})`;
    await admin`insert into pcmso_documents
      (id, org_id, company_id, version, cycle_start, cycle_end, exam_plan_id, content,
       content_sha256, generated_by)
      values (${PREVIEW}, 'org_a', ${X.companyA2}, 1, '2026-01-01', '2026-12-31', ${PLAN},
              '{}'::jsonb, ${HASH}, ${X.owner})`;
    expect((await trailAs(OWNER, X.companyA2)).documents.pcmso?.state).toBe("preview");
    await admin`insert into pcmso_signed_documents (id, org_id, company_id,
        preview_document_id, preview_sha256, exam_plan_id, origin, signature_method,
        signer_name, signer_registration, signer_uf, signed_on, verification_reference,
        storage_path, file_sha256, size_bytes, registered_by)
      values (gen_random_uuid(), 'org_a', ${X.companyA2}, ${PREVIEW}, ${HASH}, ${PLAN},
        'coordinator', 'icp_brasil', 'Dra. Fictícia', '61001', 'MA', '2026-02-01',
        'Conferência fictícia', 'org_a/hub/p5.pdf', ${HASH}, 10, ${X.owner})`;
    const a2 = await trailAs(OWNER, X.companyA2);
    expect(a2.documents.pcmso?.state).toBe("available");
    // Princípio 2: o PCMSO da A2 não vale para a A.
    expect((await trailAs(OWNER, I.companyA)).documents.pcmso?.state).toBe("none");
    // Sigilo: o payload não carrega nada do documento além do estado.
    expect(JSON.stringify(a2)).not.toMatch(/Dra\. Fictícia|org_a\/hub|61001/);
  });

  it("falha na leitura do PCMSO: 'error' só nele; PGR e trilhas seguem", async () => {
    await admin.unsafe("revoke select on public.pcmso_signed_documents from app_runtime");
    try {
      const a2 = await trailAs(OWNER, X.companyA2);
      expect(a2.documents.pcmso?.state).toBe("error");
      expect(a2.documents.pgr?.state).toBe("signed");
      expect(a2.tracks.map((t) => t.state)).toEqual(["active", "active"]);
    } finally {
      await admin.unsafe("grant select on public.pcmso_signed_documents to app_runtime");
    }
  });

  it("desempenho: uma transação e consultas constantes por empresa", async () => {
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
    const empty = await measure(OWNER, COMPANY_NO_MODULE);
    const scoped = await measure(SCOPED, I.companyA);
    for (const m of [a, a2, empty, scoped]) expect(m.transactions).toBe(1);
    // Sem N+1: empresas com PGR fazem as mesmas consultas; sem PGR, a aprovação nem é lida.
    expect(a2.queries).toBe(a.queries);
    expect(empty.queries).toBeLessThanOrEqual(a.queries);
    // Colaborador: + a leitura do próprio escopo (um savepoint a mais).
    expect(scoped.queries).toBeLessThanOrEqual(a.queries + 3);
    console.log(
      `P5-MEDIDA hub: empresa A ${a.queries} consultas ${a.ms} ms · A2 ${a2.queries} ` +
        `consultas ${a2.ms} ms · sem módulo ${empty.queries} consultas ${empty.ms} ms · ` +
        `colaborador ${scoped.queries} consultas ${scoped.ms} ms · 1 transação cada`,
    );
  });
});
