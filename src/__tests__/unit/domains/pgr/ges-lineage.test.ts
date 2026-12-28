import { lineageGesIds, resolveEffectiveGes } from "@/shared/domains/pgr/ges-lineage";

const v1 = { id: "g1", lineageId: null, versionNumber: 1 };
const v2 = { id: "g2", lineageId: "g1", versionNumber: 2 };
const v3 = { id: "g3", lineageId: "g1", versionNumber: 3 };
const other = { id: "o1", lineageId: null, versionNumber: 1 };

describe("resolveEffectiveGes", () => {
  it("GES sem versão vale por si", () => {
    expect(resolveEffectiveGes([other], new Set())).toEqual(new Map([["o1", "o1"]]));
  });

  it("enquanto a versão nova não é emitida, vale a que está no PGR emitido", () => {
    const map = resolveEffectiveGes([v1, v2, other], new Set(["g1"]));

    expect(map.get("g1")).toBe("g1");
    expect(map.get("g2")).toBe("g1");
    expect(map.get("o1")).toBe("o1");
  });

  it("depois de emitida, a versão nova passa a valer para toda a linhagem", () => {
    const map = resolveEffectiveGes([v1, v2, v3], new Set(["g1", "g2"]));

    expect([map.get("g1"), map.get("g2"), map.get("g3")]).toEqual(["g2", "g2", "g2"]);
  });

  it("sem nenhum PGR emitido, vale a versão mais nova", () => {
    const map = resolveEffectiveGes([v2, v1], new Set());

    expect([map.get("g1"), map.get("g2")]).toEqual(["g2", "g2"]);
  });
});

describe("lineageGesIds", () => {
  const effective = resolveEffectiveGes([v1, v2, other], new Set(["g1", "g2"]));

  it("alvo na versão nova alcança quem ficou lotado na versão anterior", () => {
    expect(lineageGesIds(effective, ["g2"]).sort()).toEqual(["g1", "g2"]);
  });

  it("alvo gravado na versão anterior alcança quem foi lotado na versão nova", () => {
    expect(lineageGesIds(effective, ["g1"]).sort()).toEqual(["g1", "g2"]);
  });

  it("não puxa GES de outra linhagem e mantém id fora do mapa", () => {
    expect(lineageGesIds(effective, ["o1", "x9"]).sort()).toEqual(["o1", "x9"]);
  });
});
