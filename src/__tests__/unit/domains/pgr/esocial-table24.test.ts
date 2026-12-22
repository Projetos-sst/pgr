import {
  hasTable24Agents,
  searchTable24,
  table24CodeError,
  table24Entry,
  table24EntriesFor,
  table24Label,
  isTable24Code,
} from "@/shared/domains/pgr/esocial-table24";
import { ESOCIAL_TABLE24 } from "@/shared/domains/pgr/esocial-table24-data";

const GENERAL = ["04.01.001", "04.01.002", "05.01.001", "09.01.001"];

describe("table24Entry / isTable24Code", () => {
  it("finds an official code with its exact name", () => {
    expect(table24Entry("02.01.001")).toEqual({
      code: "02.01.001",
      name: "Ruído",
    });
    expect(isTable24Code("02.01.001")).toBe(true);
  });

  it("returns null for unknown or empty codes", () => {
    expect(table24Entry("99.99.999")).toBeNull();
    expect(isTable24Code("")).toBe(false);
  });
});

describe("table24EntriesFor", () => {
  it("maps physical to 02, chemical to 01 and biological to 03", () => {
    const agentsOnly = (agentType: string) =>
      table24EntriesFor(agentType).filter((entry) => !GENERAL.includes(entry.code));
    const physical = agentsOnly("physical");
    const chemical = agentsOnly("chemical");
    const biological = agentsOnly("biological");
    expect(physical.length).toBeGreaterThan(0);
    expect(physical.every((entry) => entry.code.startsWith("02."))).toBe(true);
    expect(chemical.length).toBeGreaterThan(0);
    expect(chemical.every((entry) => entry.code.startsWith("01."))).toBe(true);
    expect(biological.length).toBeGreaterThan(0);
    expect(biological.every((entry) => entry.code.startsWith("03."))).toBe(true);
  });

  it("returns every table entry of each group and nothing else", () => {
    const total = ["01.", "02.", "03."].reduce(
      (sum, prefix) =>
        sum + ESOCIAL_TABLE24.filter((entry) => entry.code.startsWith(prefix)).length,
      0,
    );
    const grouped =
      table24EntriesFor("chemical").length +
      table24EntriesFor("physical").length +
      table24EntriesFor("biological").length;
    expect(grouped).toBe(total + 3 * GENERAL.length);
  });

  it("offers the general situation codes (04, 05, 09) in every group", () => {
    for (const agentType of [
      "physical",
      "ergonomic",
      "accident",
      "mechanical",
      "psychosocial",
    ]) {
      const codes = table24EntriesFor(agentType).map((entry) => entry.code);
      expect(codes).toEqual(expect.arrayContaining(GENERAL));
    }
  });

  it("groups outside the table get only the general codes", () => {
    for (const agentType of [
      "ergonomic",
      "accident",
      "mechanical",
      "psychosocial",
      "x",
    ]) {
      expect(table24EntriesFor(agentType).map((entry) => entry.code)).toEqual(GENERAL);
      expect(hasTable24Agents(agentType)).toBe(false);
    }
    expect(hasTable24Agents("chemical")).toBe(true);
  });

  it("accepts 09.01.001 (no noxious agent) in any group", () => {
    expect(table24CodeError("ergonomic", "09.01.001")).toBeNull();
    expect(table24CodeError("chemical", "09.01.001")).toBeNull();
  });
});

describe("table24Label", () => {
  it("formats code and name with an em dash", () => {
    expect(table24Label("02.01.001")).toBe("02.01.001 — Ruído");
  });

  it("falls back to the raw code when it is not in the table", () => {
    expect(table24Label("99.99.999")).toBe("99.99.999");
  });
});

describe("searchTable24", () => {
  it("finds by name ignoring accents and case, only inside the group", () => {
    const { items } = searchTable24("chemical", { q: "MANGANES" });
    expect(items.map((item) => item.value)).toEqual(["01.14.001"]);
    expect(searchTable24("physical", { q: "manganes" }).items).toEqual([]);
  });

  it("finds by code and caps the page, telling there is more", () => {
    expect(searchTable24("physical", { q: "02.01.014" }).items[0]?.value).toBe(
      "02.01.014",
    );
    const page = searchTable24("chemical", { q: "" });
    expect(page.items).toHaveLength(20);
    expect(page.hasMore).toBe(true);
  });

  it("resolves a chosen value by id and keeps a saved code outside the table", () => {
    expect(searchTable24("physical", { q: "", id: "02.01.001" }).items).toEqual([
      { value: "02.01.001", label: "02.01.001 — Ruído" },
    ]);
    expect(
      searchTable24("physical", { q: "", id: "LEGADO-1" }, "LEGADO-1").items,
    ).toEqual([
      {
        value: "LEGADO-1",
        label: "Código salvo: LEGADO-1 (fora da Tabela 24 para este grupo)",
      },
    ]);
  });
});
