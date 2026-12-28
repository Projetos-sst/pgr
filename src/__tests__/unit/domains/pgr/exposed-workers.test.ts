import { resolveExposedTotal } from "@/shared/domains/pgr/exposed-workers";

describe("exposed workers aggregation (R1 / FR-019/020)", () => {
  describe("resolveExposedTotal", () => {
    it("returns 0 when there are no associations (undefined row)", () => {
      expect(resolveExposedTotal(undefined)).toBe(0);
    });

    it("returns 0 when the coalesced sum is null", () => {
      expect(resolveExposedTotal({ total: null })).toBe(0);
    });

    it("returns the summed worker_count when present", () => {
      expect(resolveExposedTotal({ total: 5 })).toBe(5);
    });

    it("never yields null nor throws", () => {
      expect(resolveExposedTotal({ total: 0 })).toBe(0);
      expect(typeof resolveExposedTotal(undefined)).toBe("number");
    });
  });
});
