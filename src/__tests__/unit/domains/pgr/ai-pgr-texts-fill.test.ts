import {
  OBJECTIVE_NORMATIVE_HEAD,
  applyPgrTextsFill,
  composeObjective,
  parseModelPgrTexts,
  type FilledPgrTexts,
} from "@/shared/domains/pgr/ai-pgr-texts-fill";
import { PGR_DOCX_EDITABLE_DEFAULTS } from "@/shared/domains/pgr/pgr-docx/text-overrides";

const STANDARD = {
  introduction: PGR_DOCX_EDITABLE_DEFAULTS.texts.introduction,
  objective: PGR_DOCX_EDITABLE_DEFAULTS.texts.objective,
};

describe("OBJECTIVE_NORMATIVE_HEAD", () => {
  it("é o início do objetivo padrão até a alínea f da NR-01, sem o trecho de canteiro de obras", () => {
    expect(STANDARD.objective.startsWith(OBJECTIVE_NORMATIVE_HEAD)).toBe(true);
    expect(OBJECTIVE_NORMATIVE_HEAD).toContain(
      "IV. adoção de medidas de proteção individual.",
    );
    expect(
      OBJECTIVE_NORMATIVE_HEAD.endsWith(
        "f) acompanhar o controle dos riscos ocupacionais.",
      ),
    ).toBe(true);
    expect(OBJECTIVE_NORMATIVE_HEAD).not.toContain("canteiros de obras");
  });
});

describe("parseModelPgrTexts", () => {
  it("aceita introdução e escopo, com um parágrafo por linha", () => {
    expect(
      parseModelPgrTexts({
        introduction:
          "  {empresa}, que presta serviços de atendimento ao público, apresenta o PGR. ",
        objectiveScope:
          "O PGR abrange o estabelecimento.\n\nContempla os GES de atendimento.",
      }),
    ).toEqual({
      introduction:
        "{empresa}, que presta serviços de atendimento ao público, apresenta o PGR.",
      objectiveScope:
        "O PGR abrange o estabelecimento.\nContempla os GES de atendimento.",
    });
  });

  it("tira as alíneas normativas que o modelo repetir no escopo", () => {
    const filled = parseModelPgrTexts({
      objectiveScope:
        "a) evitar os riscos ocupacionais que possam ser originados no trabalho;\nO PGR abrange a filial.",
    });
    expect(filled?.objectiveScope).toBe("O PGR abrange a filial.");
  });

  it("tira a frase que cita programa extinto (PPRA, PCMAT) e mantém o resto da linha", () => {
    const filled = parseModelPgrTexts({
      objectiveScope:
        "O PGR abrange a obra. Ele se integra ao PCMSO, ao PPRA e ao LTCAT.\nO PCMAT da obra segue anexo.",
    });
    expect(filled?.objectiveScope).toBe("O PGR abrange a obra.");
  });

  it("sem nada aproveitável devolve null", () => {
    expect(parseModelPgrTexts({ introduction: " ", objectiveScope: "" })).toBeNull();
    expect(parseModelPgrTexts({})).toBeNull();
  });
});

describe("composeObjective", () => {
  it("mantém a parte normativa literal e acrescenta o escopo da IA", () => {
    expect(composeObjective("O PGR abrange a filial.")).toBe(
      `${OBJECTIVE_NORMATIVE_HEAD}\nO PGR abrange a filial.`,
    );
  });
});

describe("applyPgrTextsFill", () => {
  const filled: FilledPgrTexts = {
    introduction: "{empresa}, do ramo de serviços, apresenta o PGR.",
    objectiveScope: "O PGR abrange a filial de atendimento.",
  };

  it("troca só os textos que ainda estão no padrão e diz quais", () => {
    const result = applyPgrTextsFill(STANDARD, STANDARD, filled);

    expect(result.values.introduction).toBe(filled.introduction);
    expect(result.values.objective).toBe(
      `${OBJECTIVE_NORMATIVE_HEAD}\nO PGR abrange a filial de atendimento.`,
    );
    expect(result.filled).toEqual(["introduction", "objective"]);
  });

  it("nunca sobrescreve texto que a pessoa já alterou", () => {
    const current = { ...STANDARD, introduction: "Texto escrito pela pessoa." };

    const result = applyPgrTextsFill(current, STANDARD, filled);

    expect(result.values.introduction).toBe("Texto escrito pela pessoa.");
    expect(result.filled).toEqual(["objective"]);
  });

  it("campo que a IA não devolveu fica como está", () => {
    const result = applyPgrTextsFill(STANDARD, STANDARD, {
      introduction: null,
      objectiveScope: "Escopo.",
    });
    expect(result.values.introduction).toBe(STANDARD.introduction);
    expect(result.filled).toEqual(["objective"]);
  });
});
