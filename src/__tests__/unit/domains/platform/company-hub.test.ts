/**
 * F8 · P5 — hub da empresa (domínio puro): estado do PGR e do PCMSO (§7.2/§7.3) e registro das
 * seções (`companyHubSections`) com a visibilidade por serviço e acesso.
 */
import {
  companyDocumentStates,
  companyHubSections,
  hubSectionVisibility,
  pcmsoDocumentState,
  pgrDocumentState,
} from "@/shared/domains/platform/company-hub";
import type { TrailFacts } from "@/shared/domains/platform/success-trail";
import { withApprovalVersion } from "@/shared/domains/platform/trail-tracks";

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
    expect(pgrDocumentState(input)).toBe(expected);
  });

  it("falha na leitura do PGR é erro, nunca 'nenhum documento'", () => {
    expect(pgrDocumentState(facts({}, ["pgr"]))).toBe("error");
  });

  it("falha na aprovação só importa antes de assinar", () => {
    expect(pgrDocumentState(facts({ pgrs: 1 }, ["approval"]))).toBe("error");
    expect(pgrDocumentState(facts({ pgrs: 1, refSigned: 1 }, ["approval"]))).toBe(
      "signed",
    );
  });

  it("parecer favorável não conferido contra a versão atual → não verificado", () => {
    const unverified = withApprovalVersion(
      facts({ pgrs: 1, approvalRequired: 1, approvalDecidedApproved: 1 }),
    );
    expect(pgrDocumentState(unverified)).toBe("error");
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
    expect(pcmsoDocumentState(input)).toBe(expected);
  });
});

describe("companyDocumentStates", () => {
  const published = facts({ pgrs: 1, refPublished: 1, pcmsoCurrentSigned: 1 });

  it("só os serviços ativos têm estado de documento", () => {
    expect(
      companyDocumentStates(published, { pgr: "active", medicine: "active" }),
    ).toEqual({ pgr: "available", pcmso: "available" });
    for (const state of ["not_enabled", "restricted", "error"] as const)
      expect(companyDocumentStates(published, { pgr: state, medicine: state })).toEqual({
        pgr: null,
        pcmso: null,
      });
  });
});

describe("companyHubSections", () => {
  const ctx = { companyId: COMPANY, pgrId: null };
  const section = (key: string) => companyHubSections.find((s) => s.key === key)!;

  it("todo link é interno e leva a própria empresa", () => {
    for (const s of companyHubSections)
      for (const link of s.links) {
        const href = link.href(ctx);
        expect(href.startsWith("/")).toBe(true);
        expect(href.startsWith("//")).toBe(false);
        expect(href).toContain(COMPANY);
      }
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
    expect(pgr.href({ companyId: COMPANY, pgrId: PGR })).toBe(`/pgr/${PGR}`);
    expect(pgr.href(ctx)).toBe(`/pgr/new?companyId=${COMPANY}`);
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
