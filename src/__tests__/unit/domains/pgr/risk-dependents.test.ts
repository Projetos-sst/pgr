import { otherPgrLabel } from "@/shared/domains/pgr/risk-dependents";

const OPEN = { id: "pgr-1", company: "Empresa", workUnit: "Obra", issuedAt: null };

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
