import { scopeCompaniesToPgr } from "../pgr-scope";

const A = { id: "a", razaoSocial: "Empresa A Teste" };
const B = { id: "b", razaoSocial: "Empresa B Teste" };

describe("scopeCompaniesToPgr", () => {
  it("vindo de um PGR, só oferece a empresa do PGR", () => {
    expect(scopeCompaniesToPgr([A, B], "b")).toEqual([B]);
  });

  it("sem PGR, oferece todas as empresas", () => {
    expect(scopeCompaniesToPgr([A, B], null)).toEqual([A, B]);
  });
});
