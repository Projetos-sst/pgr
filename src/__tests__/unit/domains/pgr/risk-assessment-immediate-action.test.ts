import {
  immediateActionErrors,
  immediateActionSummary,
  normalizeImmediateAction,
  riskAssessmentInputSchema,
} from "@/shared/domains/pgr/risk-assessment";

describe("immediateActionErrors", () => {
  it("intolerável exige providência e descrição", () => {
    expect(immediateActionErrors({}, "intolerable")).toEqual({
      immediateAction: "Escolha paralisação da atividade ou medida provisória.",
      immediateActionDescription: "Descreva a providência adotada.",
    });
  });

  it("intolerável com paralisação e descrição não tem erro", () => {
    expect(
      immediateActionErrors(
        { immediateAction: "activity_stopped", immediateActionDescription: "Parou" },
        "intolerable",
      ),
    ).toEqual({});
  });

  it("intolerável com descrição só de espaços continua com erro", () => {
    expect(
      Object.keys(
        immediateActionErrors(
          { immediateAction: "provisional_measure", immediateActionDescription: "  " },
          "intolerable",
        ),
      ),
    ).toEqual(["immediateActionDescription"]);
  });

  it("substancial exige a resposta sobre a atividade", () => {
    expect(Object.keys(immediateActionErrors({}, "substantial"))).toEqual([
      "activityInProgress",
    ]);
    expect(
      Object.keys(immediateActionErrors({ activityInProgress: null }, "substantial")),
    ).toEqual(["activityInProgress"]);
  });

  it("substancial com atividade parada não exige providência", () => {
    expect(immediateActionErrors({ activityInProgress: false }, "substantial")).toEqual(
      {},
    );
  });

  it("substancial em andamento exige medida provisória e descrição", () => {
    expect(
      immediateActionErrors(
        { activityInProgress: true, immediateAction: "activity_stopped" },
        "substantial",
      ),
    ).toEqual({
      immediateAction:
        "Risco substancial com atividade em andamento: registre uma medida provisória.",
      immediateActionDescription: "Descreva a providência adotada.",
    });
    expect(
      immediateActionErrors(
        {
          activityInProgress: true,
          immediateAction: "provisional_measure",
          immediateActionDescription: "Isolamento da área",
        },
        "substantial",
      ),
    ).toEqual({});
  });

  it.each(["moderate", "tolerable", "trivial", null] as const)(
    "%s não tem erro",
    (result) => {
      expect(immediateActionErrors({}, result)).toEqual({});
    },
  );
});

describe("normalizeImmediateAction", () => {
  const filled = {
    activityInProgress: true,
    immediateAction: "provisional_measure",
    immediateActionDescription: "  Isolamento  ",
  };

  it.each(["moderate", "tolerable", "trivial", null] as const)(
    "%s grava os três campos como null",
    (result) => {
      expect(normalizeImmediateAction(filled, result)).toEqual({
        activityInProgress: null,
        immediateAction: null,
        immediateActionDescription: null,
      });
    },
  );

  it("intolerável mantém a providência com a descrição aparada", () => {
    expect(normalizeImmediateAction(filled, "intolerable")).toEqual({
      activityInProgress: true,
      immediateAction: "provisional_measure",
      immediateActionDescription: "Isolamento",
    });
  });

  it("substancial em andamento mantém e sem andamento zera a providência", () => {
    expect(normalizeImmediateAction(filled, "substantial").immediateAction).toBe(
      "provisional_measure",
    );
    expect(
      normalizeImmediateAction({ ...filled, activityInProgress: false }, "substantial"),
    ).toEqual({
      activityInProgress: false,
      immediateAction: null,
      immediateActionDescription: null,
    });
  });
});

describe("riskAssessmentInputSchema — providência imediata", () => {
  const base = {
    criterion: "qualitative",
    probability: 5,
    severity: 5,
    uncertaintyDegree: 0,
    assessedAt: "2026-07-08",
  };

  it("campos ausentes viram null/undefined e vazio vira null", () => {
    const parsed = riskAssessmentInputSchema.parse({
      ...base,
      activityInProgress: null,
      immediateAction: "",
      immediateActionDescription: "   ",
    });
    expect(parsed.activityInProgress).toBeNull();
    expect(parsed.immediateAction).toBeUndefined();
    expect(parsed.immediateActionDescription).toBeNull();
  });

  it("aceita providência válida e recusa valor desconhecido", () => {
    const parsed = riskAssessmentInputSchema.parse({
      ...base,
      activityInProgress: true,
      immediateAction: "activity_stopped",
      immediateActionDescription: " Parada geral ",
    });
    expect(parsed.immediateAction).toBe("activity_stopped");
    expect(parsed.immediateActionDescription).toBe("Parada geral");
    expect(
      riskAssessmentInputSchema.safeParse({ ...base, immediateAction: "outra" }).success,
    ).toBe(false);
  });
});

describe("immediateActionSummary", () => {
  it("resume a exigência pela classificação", () => {
    expect(immediateActionSummary("intolerable")).toBe(
      "Risco intolerável: registre a paralisação da atividade ou uma medida provisória antes de salvar.",
    );
    expect(immediateActionSummary("substantial")).toBe(
      "Risco substancial com atividade em andamento: registre uma medida provisória.",
    );
  });
});
