import { otherPgrLabel, splitOtherPgrs } from "@/shared/domains/pgr/risk-dependents";

const OPEN = { company: "Empresa", workUnit: "Obra", issuedAt: null, locked: false };

describe("otherPgrLabel", () => {
  it("junta empresa e obra", () => {
    expect(otherPgrLabel(OPEN)).toBe("Empresa · Obra");
  });

  it("sem obra mostra só a empresa", () => {
    expect(otherPgrLabel({ ...OPEN, workUnit: null })).toBe("Empresa");
  });

  it("diferencia dois PGRs da mesma obra pela data de emissão", () => {
    expect(otherPgrLabel({ ...OPEN, issuedAt: "2026-11-01" })).toBe(
      "Empresa · Obra · emitido em 01/11/2026",
    );
  });
});

describe("splitOtherPgrs", () => {
  it("separa os PGRs assinados ou publicados dos editáveis, mantendo a ordem", () => {
    expect(
      splitOtherPgrs([
        OPEN,
        { ...OPEN, company: "Travada", locked: true },
        { ...OPEN, company: "Outra" },
      ]),
    ).toEqual({
      pgrs: ["Empresa · Obra", "Outra · Obra"],
      lockedPgrs: ["Travada · Obra"],
    });
  });

  it("sem outros PGRs devolve as duas listas vazias", () => {
    expect(splitOtherPgrs([])).toEqual({ pgrs: [], lockedPgrs: [] });
  });
});
