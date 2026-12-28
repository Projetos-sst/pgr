import {
  companyOptionsQuerySchema,
  containsPattern,
  escapeLikePattern,
  gesOptionsQuerySchema,
  joinDescription,
  SELECT_OPTIONS_LIMIT,
  toOptionsPage,
} from "@/shared/domains/platform/select-options";

const ID = "11111111-1111-1111-1111-111111111111";

describe("select-options — busca do seletor (F8 · P11)", () => {
  it("escapa os curingas do ILIKE: o termo é sempre literal", () => {
    expect(escapeLikePattern("100%")).toBe("100\\%");
    expect(escapeLikePattern("a_b")).toBe("a\\_b");
    expect(escapeLikePattern("c:\\x")).toBe("c:\\\\x");
    expect(containsPattern("5%_")).toBe("%5\\%\\_%");
    expect(containsPattern("Obra")).toBe("%Obra%");
  });

  it("corta no limite e diz que há mais (busca limit + 1)", () => {
    const rows = Array.from({ length: SELECT_OPTIONS_LIMIT + 1 }, (_, i) => i);
    const page = toOptionsPage(rows, (i) => ({ value: String(i), label: `#${i}` }));
    expect(page.items).toHaveLength(SELECT_OPTIONS_LIMIT);
    expect(page.hasMore).toBe(true);
    expect(toOptionsPage([1], (i) => ({ value: "x", label: String(i) })).hasMore).toBe(
      false,
    );
  });

  it("q vazio ou ausente vira ''; contexto vazio vira ausente; id precisa ser UUID", () => {
    expect(gesOptionsQuerySchema.parse({})).toEqual({ q: "" });
    expect(gesOptionsQuerySchema.parse({ q: "  ab ", companyId: "" })).toEqual({
      q: "ab",
    });
    expect(gesOptionsQuerySchema.parse({ companyId: ID }).companyId).toBe(ID);
    expect(gesOptionsQuerySchema.safeParse({ companyId: "x" }).success).toBe(false);
    expect(gesOptionsQuerySchema.safeParse({ id: "1 or 1=1" }).success).toBe(false);
  });

  it("recusa busca longa demais e módulo desconhecido; ignora chaves extras (page)", () => {
    expect(gesOptionsQuerySchema.safeParse({ q: "x".repeat(101) }).success).toBe(false);
    expect(companyOptionsQuerySchema.safeParse({ module: "x" }).success).toBe(false);
    expect(companyOptionsQuerySchema.parse({ module: "pgr", page: "2" })).toEqual({
      q: "",
      module: "pgr",
    });
  });

  it("linha de apoio junta só as partes não vazias", () => {
    expect(joinDescription("Matrícula 12", null, " Pedreiro ")).toBe(
      "Matrícula 12 · Pedreiro",
    );
    expect(joinDescription(null, "", undefined)).toBeNull();
  });
});
