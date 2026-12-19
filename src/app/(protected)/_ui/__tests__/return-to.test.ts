import {
  assessmentAfterSave,
  controlMeasureAfterSave,
  riskAfterSave,
} from "../after-save";
import { pgrIdFromReturnTo, returnLabel, withReturnTo } from "../return-to";
import { safeReturnTo } from "../safe-return-to";

const RISK = "11111111-1111-4111-8111-111111111111";
const PGR = "33333333-3333-4333-8333-333333333333";
const GES = "44444444-4444-4444-8444-444444444444";
const INVENTORY = `/pgr/${PGR}?tab=consolidated`;
const GES_ANCHOR = `/ges/${GES}/edit#riscos`;

describe("withReturnTo", () => {
  it("sem returnTo devolve o caminho intacto", () => {
    expect(withReturnTo("/risks/x/edit", null)).toBe("/risks/x/edit");
    expect(withReturnTo("/risks/x/edit#a", null)).toBe("/risks/x/edit#a");
  });

  it("acrescenta com ? ou & conforme a query existente", () => {
    expect(withReturnTo("/a", "/pgr/p")).toBe("/a?returnTo=%2Fpgr%2Fp");
    expect(withReturnTo("/a?page=2", "/pgr/p")).toBe("/a?page=2&returnTo=%2Fpgr%2Fp");
  });

  it("coloca a query antes da âncora do próprio caminho", () => {
    expect(withReturnTo("/x/edit#riscos", "/pgr/p")).toBe(
      "/x/edit?returnTo=%2Fpgr%2Fp#riscos",
    );
    expect(withReturnTo("/x?a=1#riscos", "/pgr/p")).toBe(
      "/x?a=1&returnTo=%2Fpgr%2Fp#riscos",
    );
  });

  it("codifica o destino, inclusive a âncora dele", () => {
    expect(withReturnTo("/a", GES_ANCHOR)).toBe(
      `/a?returnTo=${encodeURIComponent(GES_ANCHOR)}`,
    );
  });
});

describe("returnLabel", () => {
  it("rotula pelo destino", () => {
    expect(returnLabel(INVENTORY, "Voltar ao risco")).toBe("Voltar ao inventário");
    expect(returnLabel(GES_ANCHOR, "Voltar ao risco")).toBe("Voltar ao GES");
    expect(returnLabel(null, "Voltar ao risco")).toBe("Voltar ao risco");
    expect(returnLabel("/risks", "Voltar ao risco")).toBe("Voltar ao risco");
  });

  it("rotula o retorno ao PGR pela aba de origem", () => {
    expect(returnLabel(`/pgr/${PGR}?tab=ges`, "Voltar")).toBe("Voltar ao PGR");
    expect(returnLabel(`/pgr/${PGR}?tab=documents`, "Voltar")).toBe(
      "Voltar à Conferência",
    );
    expect(returnLabel(`/pgr/${PGR}?tab=consolidated`, "Voltar")).toBe(
      "Voltar ao inventário",
    );
    expect(returnLabel(`/pgr/${PGR}`, "Voltar")).toBe("Voltar ao inventário");
  });
});

describe("safeReturnTo com âncora e aninhamento", () => {
  it("mantém a âncora do destino", () => {
    expect(safeReturnTo(GES_ANCHOR)).toBe(GES_ANCHOR);
  });

  it("aceita um nível de aninhamento e a âncora sobrevive à volta completa", () => {
    const list = withReturnTo(`/risks/${RISK}/control-measures`, GES_ANCHOR);
    const nested = withReturnTo("/risks/x/edit", list);
    expect(safeReturnTo(list)).toBe(list);
    expect(safeReturnTo(nested)).toBe(nested);
    const url = new URL(list, "http://x.invalid");
    const inner = url.searchParams.get("returnTo");
    expect(inner).toBe(GES_ANCHOR);
    expect(safeReturnTo(inner)).toBe(GES_ANCHOR);
  });

  it("aceita a lista aninhada do inventário", () => {
    const list = withReturnTo(`/risks/${RISK}/control-measures`, INVENTORY);
    expect(safeReturnTo(list)).toBe(list);
  });

  it("recusa destino externo, inclusive aninhado", () => {
    expect(safeReturnTo("https://evil.com")).toBeNull();
    expect(safeReturnTo("//evil.com")).toBeNull();
    expect(safeReturnTo(`/risks/x?returnTo=${encodeURIComponent("//evil.com")}`)).toBe(
      `/risks/x?returnTo=${encodeURIComponent("//evil.com")}`,
    );
    expect(safeReturnTo("/%2F%2Fevil.com")).toBeNull();
  });
});

describe("destino depois de salvar", () => {
  it("sem returnTo é igual ao de hoje", () => {
    expect(riskAfterSave({ mode: "update", id: RISK, returnTo: null })).toBe(
      `/risks/${RISK}`,
    );
    expect(riskAfterSave({ mode: "update", id: RISK })).toBe(`/risks/${RISK}`);
    expect(riskAfterSave({ mode: "create", id: RISK })).toBe(`/risks/${RISK}`);
    expect(riskAfterSave({ mode: "create", id: RISK, onboarding: true })).toBe(
      "/getting-started",
    );
    expect(assessmentAfterSave({ riskId: RISK, returnTo: null })).toBe(
      `/risks/${RISK}/assessments`,
    );
    expect(controlMeasureAfterSave({ riskId: RISK, returnTo: null })).toBe(
      `/risks/${RISK}/control-measures`,
    );
  });

  it("com returnTo seguro volta para ele", () => {
    expect(riskAfterSave({ mode: "update", id: RISK, returnTo: INVENTORY })).toBe(
      INVENTORY,
    );
    expect(assessmentAfterSave({ riskId: RISK, returnTo: INVENTORY })).toBe(INVENTORY);
    expect(controlMeasureAfterSave({ riskId: RISK, returnTo: GES_ANCHOR })).toBe(
      GES_ANCHOR,
    );
  });

  it("returnTo externo é recusado", () => {
    expect(riskAfterSave({ mode: "update", id: RISK, returnTo: "//evil.com" })).toBe(
      `/risks/${RISK}`,
    );
    expect(assessmentAfterSave({ riskId: RISK, returnTo: "https://evil.com" })).toBe(
      `/risks/${RISK}/assessments`,
    );
    expect(controlMeasureAfterSave({ riskId: RISK, returnTo: "//evil.com" })).toBe(
      `/risks/${RISK}/control-measures`,
    );
  });

  it("criação de risco ignora returnTo", () => {
    expect(riskAfterSave({ mode: "create", id: RISK, returnTo: INVENTORY })).toBe(
      `/risks/${RISK}`,
    );
  });
});

const PGR_GUID = "11111111-1111-1111-1111-1111111111d4";

describe("pgrIdFromReturnTo", () => {
  it("lê o PGR de um retorno ao inventário, com ou sem âncora", () => {
    expect(pgrIdFromReturnTo(`/pgr/${PGR_GUID}?tab=consolidated&risk=r1#risk-r1`)).toBe(
      PGR_GUID,
    );
    expect(pgrIdFromReturnTo(`/pgr/${PGR_GUID}`)).toBe(PGR_GUID);
  });

  it("sem retorno ao PGR não devolve nada", () => {
    expect(pgrIdFromReturnTo(null)).toBeUndefined();
    expect(pgrIdFromReturnTo("/ges/g1/edit#riscos")).toBeUndefined();
    expect(pgrIdFromReturnTo("/pgr/new")).toBeUndefined();
    expect(pgrIdFromReturnTo("/pgr/nao-e-id?tab=consolidated")).toBeUndefined();
  });
});
