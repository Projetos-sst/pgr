import {
  applyErgonomicFill,
  emptyErgonomicDraft,
  fitErgonomicToRisk,
  parseModelErgonomicEvaluation,
  type FilledErgonomicEvaluation,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";

describe("parseModelErgonomicEvaluation", () => {
  it("aceita só inadequado como adequação: adequado exige inspeção e não vem da IA", () => {
    const filled = parseModelErgonomicEvaluation({
      method: "RULA",
      dimensions: [
        {
          dimension: "posture",
          adequacy: "inadequate",
          evidence: "tronco flexionado",
          note: "Tronco flexionado.",
        },
        { dimension: "movements", adequacy: "adequate", note: "Sem repetição." },
        { dimension: "mentalLoad", adequacy: "not_applicable", note: "" },
      ],
      notes: "Rever a altura da bancada.",
    });

    expect(filled).toEqual({
      method: "RULA",
      notes: "Rever a altura da bancada.",
      dimensions: [
        {
          dimension: "posture",
          adequacy: "inadequate",
          evidence: "tronco flexionado",
          note: "Tronco flexionado.",
        },
        {
          dimension: "movements",
          adequacy: null,
          evidence: null,
          note: "Sem repetição.",
        },
      ],
    });
  });

  it("entende o nome da dimensão e da adequação em pt-BR e ignora dimensão desconhecida ou repetida", () => {
    const filled = parseModelErgonomicEvaluation({
      dimensions: [
        {
          dimension: "Carga física",
          adequacy: "Inadequado",
          note: "Levantamento de chapas.",
        },
        { dimension: "carga fisica", adequacy: "inadequate", note: "Repetida." },
        { dimension: "Iluminação do refeitório", adequacy: "inadequate", note: "x" },
        { dimension: "Organização do trabalho", adequacy: "", note: "Metas por hora." },
      ],
    });

    expect(filled?.dimensions).toEqual([
      {
        dimension: "physicalLoad",
        adequacy: "inadequate",
        evidence: null,
        note: "Levantamento de chapas.",
      },
      {
        dimension: "workOrganization",
        adequacy: null,
        evidence: null,
        note: "Metas por hora.",
      },
    ]);
    expect(filled?.method).toBeNull();
    expect(filled?.notes).toBeNull();
  });

  it("resposta sem nada aproveitável vira null", () => {
    expect(parseModelErgonomicEvaluation({ dimensions: [] })).toBeNull();
    expect(parseModelErgonomicEvaluation("texto solto")).toBeNull();
  });
});

describe("fitErgonomicToRisk", () => {
  const risk = {
    hazard: "Levantamento manual de carga",
    description:
      "Transporte manual de chapas e painéis entre a bancada e a frente de serviço.",
    sources: null,
  };

  it("só mantém inadequado quando o trecho citado está no próprio risco", () => {
    const fitted = fitErgonomicToRisk(
      {
        method: "Equação de NIOSH",
        notes: null,
        dimensions: [
          {
            dimension: "physicalLoad",
            adequacy: "inadequate",
            evidence: "Transporte manual de chapas",
            note: "Peso das chapas.",
          },
          {
            dimension: "workOrganization",
            adequacy: "inadequate",
            evidence: "falta de pausas",
            note: "Pausas.",
          },
          {
            dimension: "physicalEnvironment",
            adequacy: "inadequate",
            evidence: null,
            note: "Piso.",
          },
        ],
      },
      risk,
    );

    expect(fitted.dimensions.map((d) => [d.dimension, d.adequacy])).toEqual([
      ["physicalLoad", "inadequate"],
      ["workOrganization", null],
      ["physicalEnvironment", null],
    ]);
  });

  it("aceita trecho em partes separadas por ponto e vírgula se todas estão no risco", () => {
    const fitted = fitErgonomicToRisk(
      {
        method: null,
        notes: null,
        dimensions: [
          {
            dimension: "physicalLoad",
            adequacy: "inadequate",
            evidence: "Levantamento manual de carga; Transporte manual de chapas",
            note: null,
          },
          {
            dimension: "posture",
            adequacy: "inadequate",
            evidence: "Levantamento manual de carga; postura curvada",
            note: null,
          },
        ],
      },
      risk,
    );
    expect(fitted.dimensions.map((d) => d.adequacy)).toEqual(["inadequate", null]);
  });

  it("palavra solta ou pedaço de palavra do risco não sustenta o Inadequado", () => {
    const fitted = fitErgonomicToRisk(
      {
        method: null,
        notes: null,
        dimensions: [
          { dimension: "posture", adequacy: "inadequate", evidence: "de", note: null },
          {
            dimension: "movements",
            adequacy: "inadequate",
            evidence: "manual",
            note: null,
          },
          {
            dimension: "physicalLoad",
            adequacy: "inadequate",
            evidence: "nsporte manu",
            note: null,
          },
        ],
      },
      risk,
    );
    expect(fitted.dimensions.map((d) => d.adequacy)).toEqual([null, null, null]);
  });

  it("compara sem acento, caixa nem espaço extra", () => {
    const fitted = fitErgonomicToRisk(
      {
        method: null,
        notes: null,
        dimensions: [
          {
            dimension: "physicalLoad",
            adequacy: "inadequate",
            evidence: "  TRANSPORTE manual de chapas e paineis ",
            note: null,
          },
        ],
      },
      risk,
    );
    expect(fitted.dimensions[0].adequacy).toBe("inadequate");
  });
});

describe("applyErgonomicFill", () => {
  const filled: FilledErgonomicEvaluation = {
    method: "Checklist de Couto",
    notes: "Rodízio de tarefas.",
    dimensions: [
      {
        dimension: "posture",
        adequacy: "inadequate",
        evidence: "em pé",
        note: "Postura em pé prolongada.",
      },
      {
        dimension: "physicalLoad",
        adequacy: "inadequate",
        evidence: "carga",
        note: "Carga manual.",
      },
    ],
  };

  it("preenche os campos vazios e devolve quais a IA preencheu", () => {
    const { draft, filled: fields } = applyErgonomicFill(emptyErgonomicDraft({}), filled);

    expect(draft.method).toBe("Checklist de Couto");
    expect(draft.posture).toBe("inadequate");
    expect(draft.postureNotes).toBe("Postura em pé prolongada.");
    expect(draft.notes).toBe("Rodízio de tarefas.");
    expect(draft.movements).toBe("");
    expect(fields).toEqual([
      "method",
      "notes",
      "posture",
      "postureNotes",
      "physicalLoad",
      "physicalLoadNotes",
    ]);
  });

  it("nunca sobrescreve o que a pessoa já informou", () => {
    const current = emptyErgonomicDraft({
      method: "REBA",
      posture: "adequate",
      physicalLoadNotes: "Anotação do profissional.",
    });

    const { draft, filled: fields } = applyErgonomicFill(current, filled);

    expect(draft.method).toBe("REBA");
    expect(draft.posture).toBe("adequate");
    expect(draft.physicalLoadNotes).toBe("Anotação do profissional.");
    expect(draft.physicalLoad).toBe("inadequate");
    expect(draft.postureNotes).toBe("");
    expect(fields).toEqual(["notes", "physicalLoad"]);
  });

  it("orientação de dimensão sem 'Inadequado' vira dica e não vai para o campo de resultado", () => {
    const result = applyErgonomicFill(emptyErgonomicDraft({}), {
      method: null,
      notes: null,
      dimensions: [
        {
          dimension: "movements",
          adequacy: null,
          evidence: null,
          note: "Observe a repetição do corte.",
        },
      ],
    });

    expect(result.draft.movementsNotes).toBe("");
    expect(result.filled).toEqual([]);
    expect(result.hints).toEqual({ movements: "Observe a repetição do corte." });
  });

  it("devolve o trecho do risco que sustenta cada 'Inadequado' aplicado", () => {
    const result = applyErgonomicFill(emptyErgonomicDraft({}), filled);
    expect(result.evidence).toEqual({ posture: "em pé", physicalLoad: "carga" });
  });
});

describe("texto da IA sem chave interna", () => {
  it("troca o nome técnico da dimensão pelo rótulo e tira a frase que fala de campo interno", () => {
    const filled = parseModelErgonomicEvaluation({
      notes:
        "Avalie principalmente a dimensão physicalLoad. Não preencher adequacy nesta dimensão. Confirme o peso das chapas.",
      dimensions: [
        { dimension: "posture", adequacy: "", note: "Compare com workOrganization." },
      ],
    });

    expect(filled?.notes).toBe(
      "Avalie principalmente a dimensão carga física. Confirme o peso das chapas.",
    );
    expect(filled?.dimensions[0].note).toBe("Compare com organização do trabalho.");
  });
});
