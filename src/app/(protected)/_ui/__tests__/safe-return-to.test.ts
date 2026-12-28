import { RETURN_TO_PREFIXES, safeReturnTo } from "../safe-return-to";

describe("safeReturnTo — aceita só caminho interno conhecido", () => {
  it.each([
    "/pgr/0b6f6a2e-1c1d-4f5e-9a0b-000000000001",
    "/ges/abc/edit#funcoes",
    "/ges/new?companyId=abc&onboarding=1",
    "/risks/r1/control-measures",
    "/getting-started",
    "/companies",
  ])("mantém %s", (value) => {
    expect(safeReturnTo(value)).toBe(value);
  });

  it("toda área permitida é aceita na raiz e abaixo dela", () => {
    for (const prefix of RETURN_TO_PREFIXES) {
      expect(safeReturnTo(prefix)).toBe(prefix);
      expect(safeReturnTo(`${prefix}/x`)).toBe(`${prefix}/x`);
    }
  });
});

describe("safeReturnTo — open redirect", () => {
  it.each([
    ["host relativo ao protocolo", "//evil.com"],
    ["host relativo ao protocolo com caminho", "//evil.com/pgr"],
    ["URL absoluta https", "https://evil.com/pgr"],
    ["URL absoluta http", "http://evil.com"],
    ["barra invertida", "/\\evil.com"],
    ["barra invertida no meio", "/pgr\\..\\evil"],
    ["esquema javascript", "javascript:alert(1)"],
    ["esquema javascript em maiúsculas", "JavaScript:alert(1)"],
    ["esquema data", "data:text/html,oi"],
    ["barras codificadas", "%2F%2Fevil.com"],
    ["barras codificadas após a barra", "/%2F%2Fevil.com"],
    ["barras codificadas em minúsculas", "/%2f%2fevil.com"],
    ["barra invertida codificada", "/%5Cevil.com"],
    ["codificação dupla", "/%252F%252Fevil.com"],
    ["tab no meio", "/\t/evil.com"],
    ["quebra de linha", "/pgr\n//evil.com"],
    ["espaço inicial", " /pgr"],
    ["sem barra inicial", "pgr/1"],
    ["codificação inválida", "/pgr/%E0%A4%A"],
  ])("recusa %s", (_label, value) => {
    expect(safeReturnTo(value)).toBeNull();
  });
});

describe("safeReturnTo — caminhos com ..", () => {
  it.each([
    "/pgr/../admin-global",
    "/pgr/..",
    "/risks/./x",
    "/pgr/%2e%2e/admin-global",
    "/pgr/%2E%2E/%2E%2E/evil",
    "/..",
  ])("recusa %s", (value) => {
    expect(safeReturnTo(value)).toBeNull();
  });
});

describe("safeReturnTo — fora das áreas permitidas", () => {
  it.each(["/admin-global", "/api/v1/companies", "/sign-in", "/pgrx", "/gesture", "/"])(
    "recusa %s",
    (value) => {
      expect(safeReturnTo(value)).toBeNull();
    },
  );
});

describe("safeReturnTo — entradas vazias e não-string", () => {
  it.each([
    ["string vazia", ""],
    ["undefined", undefined],
    ["null", null],
    ["número", 42],
    ["array (searchParam repetido)", ["/pgr", "/ges"]],
    ["objeto", { href: "/pgr" }],
    ["booleano", true],
  ])("recusa %s", (_label, value) => {
    expect(safeReturnTo(value)).toBeNull();
  });

  it("recusa texto longo demais", () => {
    expect(safeReturnTo(`/pgr/${"a".repeat(3000)}`)).toBeNull();
  });
});
