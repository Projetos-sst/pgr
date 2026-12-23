/**
 * §10 — capacidades efetivas (função pura, sem I/O). Decide só se o CTA de escrita aparece;
 * na dúvida (escopo não lido ou com falha), bloqueia.
 */
import {
  CREATE_COMPANY,
  CREATE_RECORD,
  createInArea,
  deriveCapabilities,
  noWriteAccessHint,
  requiresScopeRead,
  SCOPE_SKIPPED,
  type ScopeRead,
} from "@/shared/domains/platform/capabilities";

const SAFETY = createInArea("safety");
const HEALTH = createInArea("health");
const EITHER = createInArea("safety", "health");
const ALL = [CREATE_RECORD, CREATE_COMPANY, SAFETY, HEALTH, EITHER];

const ok = (...areas: ("safety" | "health")[]): ScopeRead => ({
  status: "ok",
  scopes: areas.map((area) => ({ area })),
});
const FAILED: ScopeRead = { status: "failed" };

describe("requiresScopeRead", () => {
  it("owner e client nunca leem o escopo", () => {
    for (const action of ALL) {
      expect(requiresScopeRead("owner", action)).toBe(false);
      expect(requiresScopeRead("client", action)).toBe(false);
    }
  });

  it("colaborador só lê para empresa e área; cadastro do escritório não depende", () => {
    expect(requiresScopeRead("collaborator", CREATE_RECORD)).toBe(false);
    expect(requiresScopeRead("collaborator", CREATE_COMPANY)).toBe(true);
    expect(requiresScopeRead("collaborator", SAFETY)).toBe(true);
  });

  it("normaliza o papel cru do Clerk", () => {
    expect(requiresScopeRead("org:admin", SAFETY)).toBe(false);
    expect(requiresScopeRead("org:member", SAFETY)).toBe(true);
  });
});

describe("deriveCapabilities", () => {
  it("owner: tudo, sem depender do escopo (nem do resultado da leitura)", () => {
    for (const read of [SCOPE_SKIPPED, FAILED, ok("health")]) {
      const caps = deriveCapabilities("owner", read);
      expect(caps.role).toBe("owner");
      expect(caps.restricted).toBe(false);
      expect(caps.areas).toEqual(["safety", "health"]);
      for (const action of ALL) expect(caps.can(action)).toBe(true);
    }
  });

  it("client: nenhum CTA de escrita", () => {
    const caps = deriveCapabilities("client", ok());
    expect(caps.role).toBe("client");
    expect(caps.areas).toEqual([]);
    for (const action of ALL) expect(caps.can(action)).toBe(false);
  });

  it("colaborador sem escopo (acesso ao escritório todo): tudo", () => {
    const caps = deriveCapabilities("collaborator", ok());
    expect(caps.restricted).toBe(false);
    expect(caps.areas).toEqual(["safety", "health"]);
    for (const action of ALL) expect(caps.can(action)).toBe(true);
  });

  it("colaborador com escopo só em health: exame sim; PGR e empresa não", () => {
    const caps = deriveCapabilities("collaborator", ok("health"));
    expect(caps.restricted).toBe(true);
    expect(caps.areas).toEqual(["health"]);
    expect(caps.can(HEALTH)).toBe(true);
    expect(caps.can(EITHER)).toBe(true);
    expect(caps.can(SAFETY)).toBe(false);
    expect(caps.can(CREATE_COMPANY)).toBe(false);
    expect(caps.can(CREATE_RECORD)).toBe(true);
  });

  it("colaborador com escopo nas duas áreas continua sem criar empresa", () => {
    const caps = deriveCapabilities("collaborator", ok("safety", "health"));
    expect(caps.can(SAFETY)).toBe(true);
    expect(caps.can(HEALTH)).toBe(true);
    expect(caps.can(CREATE_COMPANY)).toBe(false);
  });

  it.each([
    ["falha de leitura", FAILED],
    ["escopo não lido", SCOPE_SKIPPED],
  ])("colaborador, %s: bloqueia tudo o que dependia do escopo", (_label, read) => {
    const caps = deriveCapabilities("collaborator", read);
    expect(caps.restricted).toBe(true);
    expect(caps.areas).toEqual([]);
    expect(caps.can(CREATE_COMPANY)).toBe(false);
    expect(caps.can(SAFETY)).toBe(false);
    expect(caps.can(HEALTH)).toBe(false);
    expect(caps.can(EITHER)).toBe(false);
    // Cadastro do escritório não depende do escopo: segue liberado ao colaborador.
    expect(caps.can(CREATE_RECORD)).toBe(true);
  });
});

describe("noWriteAccessHint", () => {
  it("diz quem cadastra, sem sugerir que a pessoa consegue", () => {
    expect(noWriteAccessHint(SAFETY)).toBe(
      "O cadastro é feito por quem tem acesso à Segurança do Trabalho.",
    );
    expect(noWriteAccessHint(EITHER)).toBe(
      "O cadastro é feito por quem tem acesso à Segurança do Trabalho ou à Medicina do Trabalho.",
    );
    expect(noWriteAccessHint(CREATE_COMPANY)).toMatch(/todo o escritório/);
  });
});
