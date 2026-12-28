/**
 * F8 · P5 — hub da empresa (domínio puro): estado do PGR e do PCMSO (§7.2/§7.3) e registro das
 * seções (`companyHubSections`) com a visibilidade por serviço e acesso.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  companyDocumentStates,
  companyHubSections,
  hubDocumentLabel,
  hubLinkContext,
  hubSectionLinks,
  hubSectionVisibility,
  pcmsoDocumentState,
  pgrDocumentState,
  type CompanyDocumentStates,
} from "@/shared/domains/platform/company-hub";
import { officeTrailViewer } from "@/shared/domains/platform/onboarding";
import type { TrailFacts } from "@/shared/domains/platform/success-trail";
import {
  deriveCompanyTracks,
  withApprovalVersion,
} from "@/shared/domains/platform/trail-tracks";

const facts = (
  counts: Record<string, number> = {},
  failed: string[] = [],
): TrailFacts => ({ counts, failed });

const COMPANY = "00000000-0000-4000-8000-000000000001";
const PGR = "00000000-0000-4000-8000-0000000000aa";

describe("pgrDocumentState", () => {
  it.each([
    ["sem PGR", facts({ pgrs: 0 }), "none"],
    ["rascunho", facts({ pgrs: 1 }), "draft"],
    ["publicado", facts({ pgrs: 2, refPublished: 1, refSigned: 1 }), "available"],
    ["assinado sem publicação", facts({ pgrs: 1, refSigned: 1 }), "signed"],
    [
      "pedido de assinatura em aberto",
      facts({ pgrs: 1, refSignaturePending: 1 }),
      "awaiting_signature",
    ],
    [
      "aprovação exigida sem parecer",
      facts({ pgrs: 1, approvalRequired: 1 }),
      "awaiting_approval",
    ],
    [
      "aprovação válida para a versão atual",
      facts({ pgrs: 1, approvalRequired: 1, approvalApproved: 1 }),
      "draft",
    ],
  ] as const)("%s → %s", (_label, input, expected) => {
    expect(pgrDocumentState(input).state).toBe(expected);
  });

  it("falha na leitura do PGR é erro, nunca 'nenhum documento'", () => {
    expect(pgrDocumentState(facts({}, ["pgr"])).state).toBe("error");
  });

  it("falha na aprovação só importa antes de assinar", () => {
    expect(pgrDocumentState(facts({ pgrs: 1 }, ["approval"])).state).toBe("error");
    expect(pgrDocumentState(facts({ pgrs: 1, refSigned: 1 }, ["approval"])).state).toBe(
      "signed",
    );
  });

  it("parecer favorável não conferido contra a versão atual → não verificado", () => {
    const unverified = withApprovalVersion(
      facts({ pgrs: 1, approvalRequired: 1, approvalDecidedApproved: 1 }),
    );
    expect(pgrDocumentState(unverified).state).toBe("error");
  });
});

// Revisão da P5 (P2-2): sem revisor, parecer pendente, rejeitado e desatualizado não são o mesmo
// estado — o badge diz quem age, com o mesmo ator e texto da etapa `pgr.approval`.
describe("pgrDocumentState — aprovação exigida", () => {
  const ID = COMPANY;
  const base = {
    pgrEnabled: 1,
    pgrs: 1,
    refLinkedGes: 1,
    approvalRequired: 1,
    refHasAuthor: 1,
  };
  it.each([
    ["sem revisor", {}, "awaiting_approval", "owner", "administrador do escritório"],
    [
      "revisor designado",
      { approvalAssigned: 1 },
      "awaiting_approval",
      "reviewer",
      "revisor designado",
    ],
    [
      "parecer desatualizado",
      { approvalAssigned: 1, approvalStale: 1 },
      "awaiting_approval",
      "reviewer",
      "revisor designado",
    ],
    [
      "parecer rejeitado",
      { approvalAssigned: 1, approvalRejected: 1 },
      "checking",
      "author",
      "elaborador do PGR",
    ],
    [
      "rejeitado sem elaborador registrado",
      { approvalAssigned: 1, approvalRejected: 1, refHasAuthor: 0 },
      "checking",
      "office",
      "equipe do escritório",
    ],
  ] as const)("%s → %s · %s", (_label, extra, state, actor, actorName) => {
    const input = facts({ ...base, ...extra });
    const doc = pgrDocumentState(input);
    expect(doc).toMatchObject({ state, actor });
    expect(hubDocumentLabel(doc).label).toMatch(new RegExp(`· ${actorName}$`));
    // O badge e o próximo passo do mesmo cartão não se contradizem.
    const pgr = deriveCompanyTracks(
      input,
      officeTrailViewer("owner", ["safety", "health"]),
      ID,
      { optional: false },
    )[0]!;
    const step = pgr.steps.find((s) => s.key === "pgr.approval")!;
    expect(step.actor).toBe(doc.actor);
    expect(step.description).toBe(doc.detail);
    expect(hubDocumentLabel(doc).meaning).toBe(step.description);
  });

  it("desatualizado e pendente têm o mesmo ator, mas o texto diz que ficou velho", () => {
    const stale = pgrDocumentState(
      facts({ ...base, approvalAssigned: 1, approvalStale: 1 }),
    );
    expect(stale.detail).toMatch(/desatualizada/);
  });
});

describe("pcmsoDocumentState", () => {
  it.each([
    ["nada", facts(), "none"],
    ["só prévias", facts({ pcmsoPreviews: 2 }), "preview"],
    [
      "um assinado vigente",
      facts({ pcmsoPreviews: 2, pcmsoCurrentSigned: 1 }),
      "available",
    ],
    ["legado com dois vigentes (ambíguo)", facts({ pcmsoCurrentSigned: 2 }), "error"],
    ["falha de leitura", facts({ pcmsoCurrentSigned: 1 }, ["documents"]), "error"],
  ] as const)("%s → %s", (_label, input, expected) => {
    expect(pcmsoDocumentState(input)).toEqual({
      state: expected,
      actor: null,
      detail: null,
    });
  });
});

describe("companyDocumentStates", () => {
  const published = facts({ pgrs: 1, refPublished: 1, pcmsoCurrentSigned: 1 });

  it("só os serviços ativos têm estado de documento", () => {
    const both = companyDocumentStates(published, { pgr: "active", medicine: "active" });
    expect([both.pgr?.state, both.pcmso?.state]).toEqual(["available", "available"]);
    for (const state of ["not_enabled", "restricted", "error"] as const)
      expect(companyDocumentStates(published, { pgr: state, medicine: state })).toEqual({
        pgr: null,
        pcmso: null,
      });
  });
});

describe("companyHubSections", () => {
  const ctx = { companyId: COMPANY, pgrId: null, pgrUnknown: false };
  const section = (key: string) => companyHubSections.find((s) => s.key === key)!;

  it("todo link é interno e leva a própria empresa (salvo as páginas do escritório inteiro)", () => {
    for (const s of companyHubSections)
      for (const link of s.links) {
        const href = link.href(ctx);
        expect(href.startsWith("/")).toBe(true);
        expect(href.startsWith("//")).toBe(false);
        if (!link.officeWide)
          expect([link.key, href]).toEqual([link.key, expect.stringContaining(COMPANY)]);
      }
    // Só cadastros do escritório e o formulário de exame não levam a empresa.
    expect(
      companyHubSections.flatMap((s) =>
        s.links.filter((l) => l.officeWide).map((l) => l.key),
      ),
    ).toEqual(["health_exam_new", "clinics", "medicos"]);
  });

  it("chaves únicas e âncora da Medicina estável (#medicina)", () => {
    const keys = companyHubSections.flatMap((s) =>
      s.links.map((l) => `${s.key}.${l.key}`),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(section("medicine").anchor).toBe("medicina");
  });

  it("PGR: abre o de referência; sem ele, cria um para a empresa", () => {
    const pgr = section("pgr").links.find((l) => l.key === "pgr")!;
    expect(pgr.href({ ...ctx, pgrId: PGR })).toBe(`/pgr/${PGR}`);
    expect(pgr.href(ctx)).toBe(`/pgr/new?companyId=${COMPANY}`);
  });

  // Revisão da P5 (P2-1): leitura do PGR falhou → não se sabe se há PGR; nunca "criar".
  it("PGR com leitura em falha: abre a lista, nunca oferece criar (duplicata)", () => {
    const pgr = section("pgr").links.find((l) => l.key === "pgr")!;
    const docs = (state: "error" | "none" | "draft"): CompanyDocumentStates => ({
      pgr: { state, actor: null, detail: null },
      pcmso: null,
    });
    const failedRead = hubLinkContext({
      companyId: COMPANY,
      pgrId: null,
      documents: docs("error"),
    });
    expect(failedRead.pgrUnknown).toBe(true);
    expect(pgr.href(failedRead)).toBe("/pgr");
    // Sem PGR (leitura ok): criar continua certo.
    expect(
      pgr.href(
        hubLinkContext({ companyId: COMPANY, pgrId: null, documents: docs("none") }),
      ),
    ).toBe(`/pgr/new?companyId=${COMPANY}`);
    // Erro só na aprovação: o PGR de referência é conhecido e abre.
    expect(
      pgr.href(
        hubLinkContext({ companyId: COMPANY, pgrId: PGR, documents: docs("error") }),
      ),
    ).toBe(`/pgr/${PGR}`);
  });

  it.each([
    ["active", "visible"],
    ["not_enabled", "hidden"],
    ["restricted", "hidden"],
    ["error", "error"],
  ] as const)("serviço %s → seção %s", (state, expected) => {
    expect(hubSectionVisibility(section("pgr"), { pgr: state, medicine: "active" })).toBe(
      expected,
    );
    expect(
      hubSectionVisibility(section("medicine"), { pgr: "active", medicine: state }),
    ).toBe(expected);
  });

  it("os cadastros da empresa aparecem com ou sem serviço", () => {
    expect(
      hubSectionVisibility(section("registry"), {
        pgr: "not_enabled",
        medicine: "restricted",
      }),
    ).toBe("visible");
  });
});

describe("seções da Medicina (F8 · M2)", () => {
  const APP = join(__dirname, "..", "..", "..", "..", "app", "(protected)");
  const ctx = (canWriteHealth: boolean) =>
    hubLinkContext(
      { companyId: COMPANY, pgrId: PGR, documents: { pgr: null, pcmso: null } },
      { canWriteHealth },
    );

  /** Caminho da página no disco: `/companies/{id}/x` → `companies/[id]/x/page.tsx`. */
  const pageOf = (href: string) => {
    const path = href.split(/[?#]/)[0]!.replace(COMPANY, "[id]").replace(PGR, "[id]");
    const dir = path === "/companies/[id]" ? "companies/[id]/(hub)" : path.slice(1);
    return join(APP, ...dir.split("/"), "page.tsx");
  };

  it("todo link aponta para uma página que existe", () => {
    for (const section of companyHubSections)
      for (const link of section.links)
        expect([link.key, existsSync(pageOf(link.href(ctx(true))))]).toEqual([
          link.key,
          true,
        ]);
  });

  it("todas as seções médicas dependem do serviço Medicina (e da área Saúde)", () => {
    const medical = companyHubSections.filter((s) => s.key.startsWith("medicine"));
    expect(medical.map((s) => s.key)).toEqual([
      "medicine",
      "medicine_exams",
      "medicine_schedules",
      "medicine_workers",
    ]);
    for (const section of medical) {
      expect(section.service).toBe("medicine");
      expect(hubSectionVisibility(section, { medicine: "restricted" })).toBe("hidden");
    }
  });

  it("link de cadastro só com a escrita confirmada na área Saúde", () => {
    const exams = companyHubSections.find((s) => s.key === "medicine_exams")!;
    const keys = (write: boolean) => hubSectionLinks(exams, ctx(write)).map((l) => l.key);
    expect(keys(true)).toContain("health_exam_new");
    expect(keys(false)).not.toContain("health_exam_new");
    expect(keys(false)).toContain("health_exams");
  });

  it("transferência de guarda dos prontuários: rótulo pela coordenação, sem abrir prontuário", () => {
    const link = companyHubSections
      .find((s) => s.key === "medicine_workers")!
      .links.find((l) => l.key === "custody_transfers")!;
    expect(link.label).toBe("Transferência de guarda (coordenação)");
    expect(link.href(ctx(true))).toBe(`/companies/${COMPANY}/pcmso-coordinator`);
  });

  it("nenhum link leva a prontuário ou a tela clínica individual", () => {
    const hrefs = companyHubSections.flatMap((s) =>
      s.links.map((l) => l.href(ctx(true))),
    );
    expect(hrefs.filter((h) => /clinical|prontuario/.test(h))).toEqual([]);
  });
});
