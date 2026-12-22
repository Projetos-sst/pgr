import { gesRiskLinks } from "@/shared/domains/pgr/ges-risks";

const BACK = "/ges/ges-1/edit?riskPage=2&onboarding=1#riscos";
const RETURN_QUERY = `?returnTo=${encodeURIComponent(BACK)}`;

const DETAIL = `/risks/risk-1${RETURN_QUERY}`;
const EDIT = `/risks/risk-1/edit${RETURN_QUERY}`;

describe("gesRiskLinks", () => {
  it("não avaliado: o próximo passo é avaliar", () => {
    expect(gesRiskLinks("risk-1", BACK, "not_assessed")).toEqual({
      detail: DETAIL,
      edit: EDIT,
      next: { label: "Avaliar", href: `/risks/risk-1/assessments/new${RETURN_QUERY}` },
    });
  });

  it("avaliação copiada pendente: o próximo passo é confirmar a copiada, não criar outra", () => {
    expect(gesRiskLinks("risk-1", BACK, "not_assessed", true)).toEqual({
      detail: DETAIL,
      edit: EDIT,
      next: {
        label: "Confirmar avaliação",
        href: `/risks/risk-1/assessments${RETURN_QUERY}`,
      },
    });
  });

  it("sem medida: o próximo passo é cadastrar medida", () => {
    expect(gesRiskLinks("risk-1", BACK, "no_measure")).toEqual({
      detail: DETAIL,
      edit: EDIT,
      next: {
        label: "Cadastrar medida",
        href: `/risks/risk-1/control-measures/new${RETURN_QUERY}`,
      },
    });
  });

  it("incompleto: o próximo passo é completar as medidas", () => {
    expect(gesRiskLinks("risk-1", BACK, "incomplete")).toEqual({
      detail: DETAIL,
      edit: EDIT,
      next: {
        label: "Completar medidas",
        href: `/risks/risk-1/control-measures${RETURN_QUERY}`,
      },
    });
  });

  it("coberto: não há próximo passo, só o detalhe e a edição", () => {
    expect(gesRiskLinks("risk-1", BACK, "covered")).toEqual({
      detail: DETAIL,
      edit: EDIT,
      next: null,
    });
  });

  it("tolerável ou trivial sem medida: cadastrar medida é opcional, como no inventário do PGR", () => {
    const href = `/risks/risk-1/control-measures/new${RETURN_QUERY}`;
    for (const result of ["tolerable", "trivial"] as const) {
      expect(gesRiskLinks("risk-1", BACK, "no_measure", false, result).next).toEqual({
        label: "Cadastrar medida (opcional)",
        href,
      });
    }
    expect(gesRiskLinks("risk-1", BACK, "no_measure", false, "moderate").next).toEqual({
      label: "Cadastrar medida",
      href,
    });
  });

  it("o returnTo volta à mesma página da lista, com a trilha e a âncora #riscos", () => {
    const { detail } = gesRiskLinks("risk-9", BACK, "covered");
    const url = new URL(detail, "http://localhost");
    expect(url.searchParams.get("returnTo")).toBe(BACK);
  });
});
