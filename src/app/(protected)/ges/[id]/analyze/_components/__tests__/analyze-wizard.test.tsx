const mockRefresh = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh, replace: mockReplace }),
}));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  createRiskAssessmentAction: jest.fn(),
  updateRiskAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-assessment-fill", () => ({
  fillRiskAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-control-measures", () => ({
  suggestControlMeasures: jest.fn(),
  acceptSuggestedControlMeasures: jest.fn(),
}));

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { safeReturnTo } from "@/app/(protected)/_ui/safe-return-to";
import type { Risk, RiskAssessment } from "@/shared/domains/pgr/control-measure";
import { AI_CONTROL_MEASURE_KIND } from "@/shared/domains/pgr/ai-control-measure-suggestion";
import { AI_RISK_ASSESSMENT_FILL_KIND } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type {
  AiQuotaEstimate,
  RiskAnalysisQueueItem,
} from "@/shared/domains/pgr/risk-analysis-queue";
import {
  aiFillErrorMessage,
  AI_REVIEW_DISMISSED_KEY,
} from "@/shared/domains/platform/ai-review";
import {
  acceptSuggestedControlMeasures,
  suggestControlMeasures,
} from "@/shared/server/actions/pgr/ai-control-measures";
import { createRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import type { ActionError } from "@/shared/server/result";

import { AnalyzeWizard, type AnalyzeWizardProps } from "../analyze-wizard";
import {
  afterAnalysisHref,
  afterMeasuresHref,
  analysisSavedMessage,
  analyzeHref,
  completeMeasureHref,
  analysisFollowUp,
  manualMeasureHref,
  measuresSavedMessage,
  parseSavedStep,
  nextQueueId,
  resolveWizardState,
  riskTitle,
  withoutAutoHref,
} from "../queue-navigation";

const GES_ID = "33333333-3333-4333-8333-333333333333";
const RISK_A = "11111111-1111-4111-8111-111111111111";
const RISK_B = "22222222-2222-4222-8222-222222222222";

const mockedSuggest = jest.mocked(suggestControlMeasures);
const mockedAccept = jest.mocked(acceptSuggestedControlMeasures);
const mockedCreate = jest.mocked(createRiskAssessmentAction);

function queueItem(
  id: string,
  step: RiskAnalysisQueueItem["step"],
): RiskAnalysisQueueItem {
  return {
    id,
    agentType: "physical",
    hazard: "Ruído",
    description: "Ruído de compressor",
    riskLevel: null,
    result: null,
    coverage: step === "analysis" ? "not_assessed" : "no_measure",
    step,
  };
}

function riskRow(id: string): Risk {
  return {
    id,
    orgId: "org_a",
    gesId: GES_ID,
    agentType: "physical",
    hazard: "Ruído",
    description: "Ruído de compressor",
    sources: null,
    propagation: null,
    exposureTime: null,
    possibleInjuries: null,
    noxiousAgentCode: null,
    measurementUnit: null,
    concentrationIntensity: null,
    createdAt: new Date("2026-11-20T10:00:00Z"),
    updatedAt: new Date("2026-11-20T10:00:00Z"),
    deletedAt: null,
    deletedBy: null,
  };
}

function assessmentRow(riskId: string): RiskAssessment {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    orgId: "org_a",
    riskId,
    criterion: "qualitative",
    probability: 2,
    severity: 3,
    riskLevel: 6,
    uncertaintyDegree: 0,
    toleranceLimit: null,
    result: "moderate",
    evaluationMethod: null,
    measuredValue: null,
    measuredUnit: null,
    toleranceLimitValue: null,
    nr09Conclusion: null,
    activityInProgress: null,
    immediateAction: null,
    immediateActionDescription: null,
    assessedAt: "2026-11-20",
    pendingValidation: false,
    validatedAt: null,
    validatedBy: null,
    createdAt: new Date("2026-11-20T10:00:00Z"),
    updatedAt: new Date("2026-11-20T10:00:00Z"),
  };
}

function quotaWith(measuresRemaining: number | null): AiQuotaEstimate {
  return [
    {
      kind: AI_RISK_ASSESSMENT_FILL_KIND,
      needed: 1,
      remaining: measuresRemaining,
      enough: true,
    },
    {
      kind: AI_CONTROL_MEASURE_KIND,
      needed: 1,
      remaining: measuresRemaining,
      enough: measuresRemaining !== 0,
    },
  ];
}

async function openSuggestion() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
  return user;
}

function renderWizard(overrides: Partial<AnalyzeWizardProps> = {}) {
  const props: AnalyzeWizardProps = {
    gesId: GES_ID,
    item: queueItem(RISK_A, "measures"),
    risk: riskRow(RISK_A),
    assessment: assessmentRow(RISK_A),
    nextId: RISK_B,
    notice: null,
    autoMeasures: false,
    quota: quotaWith(10),
    bands: [{ classification: "moderate", maxLevel: 25 }],
    configured: true,
    today: "2026-11-20",
    ...overrides,
  };
  return render(<AnalyzeWizard {...props} />);
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
  mockRefresh.mockClear();
  mockPush.mockClear();
  mockReplace.mockClear();
  mockedSuggest.mockReset();
  mockedAccept.mockReset();
  mockedCreate.mockReset();
  mockedSuggest.mockResolvedValue({
    ok: true,
    data: {
      requiresResponsibleAndDeadline: false,
      suggestedDeadline: null,
      suggestions: [
        { controlLevel: "ppe", actionWhat: "Fornecer protetor", actionHow: "Entregar" },
      ],
    },
  });
});

describe("AnalyzeWizard — etapa de análise", () => {
  function renderAnalysis(overrides: Partial<AnalyzeWizardProps> = {}) {
    return renderWizard({
      item: queueItem(RISK_A, "analysis"),
      assessment: null,
      ...overrides,
    });
  }

  it("mostra o formulário de avaliação com o rótulo e a saída do assistente", () => {
    renderAnalysis();

    expect(screen.getByRole("button", { name: "Salvar e seguir" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Criar avaliação" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cancelar" })).not.toBeInTheDocument();
    expect(screen.queryByText("Cadastrar medida à mão")).not.toBeInTheDocument();
  });

  it("identifica o risco, a etapa e mostra descrição, fontes e exposição", () => {
    renderAnalysis({
      risk: { ...riskRow(RISK_A), sources: "Compressor", exposureTime: "habitual" },
    });

    expect(screen.getByText("Ruído · Físico")).toBeInTheDocument();
    expect(screen.getByText("Etapa 1 de 2: análise")).toBeInTheDocument();
    expect(screen.getByText("Ruído de compressor")).toBeInTheDocument();
    expect(screen.getByText("Compressor")).toBeInTheDocument();
    expect(screen.getByText("Tempo de exposição")).toBeInTheDocument();
  });

  it("pular leva ao próximo risco", () => {
    renderAnalysis();

    expect(screen.getByRole("link", { name: "Pular este risco" })).toHaveAttribute(
      "href",
      analyzeHref(GES_ID, RISK_B),
    );
  });

  it("sem próximo risco a saída é Continuar depois", () => {
    renderAnalysis({ nextId: null });

    expect(screen.getByRole("link", { name: "Continuar depois" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit`,
    );
    expect(
      screen.queryByRole("link", { name: "Pular este risco" }),
    ).not.toBeInTheDocument();
  });

  it("depois de gravar vai para as medidas do mesmo risco com o aviso e a geração pedida", async () => {
    mockedCreate.mockResolvedValue({ ok: true, data: assessmentRow(RISK_A) });
    const user = userEvent.setup();
    renderAnalysis();

    await user.click(screen.getByRole("button", { name: "Salvar e seguir" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(afterAnalysisHref(GES_ID, RISK_A)),
    );
    expect(afterAnalysisHref(GES_ID, RISK_A)).toBe(
      `/ges/${GES_ID}/analyze?risk=${RISK_A}&saved=analysis&prev=${RISK_A}&auto=1`,
    );
  });
});

describe("AnalyzeWizard — etapa de medidas", () => {
  it("mostra a faixa da etapa e a classificação gravada", () => {
    renderWizard();

    expect(screen.getByText("Ruído · Físico")).toBeInTheDocument();
    expect(screen.getByText("Etapa 2 de 2: medidas")).toBeInTheDocument();
    expect(screen.getByText("Classificação vigente")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
  });

  it("logo depois de gravar a análise abre a sugestão uma vez e tira o pedido da URL", async () => {
    renderWizard({ autoMeasures: true });

    await waitFor(() => expect(mockedSuggest).toHaveBeenCalledTimes(1));
    expect(mockedSuggest).toHaveBeenCalledWith(RISK_A);
    expect(mockReplace).toHaveBeenCalledWith(withoutAutoHref(GES_ID, RISK_A));
  });

  it("sem o pedido mostra o botão parado e não gera sozinho", async () => {
    renderWizard();

    expect(
      await screen.findByRole("button", { name: "Preencher com IA pgr-e" }),
    ).toBeInTheDocument();
    expect(mockedSuggest).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("com a cota de medidas zerada não dispara a geração", async () => {
    renderWizard({ autoMeasures: true, quota: quotaWith(0) });

    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockedSuggest).not.toHaveBeenCalled();
  });

  it("o clique no botão gera sem o pedido", async () => {
    renderWizard();

    await openSuggestion();

    await waitFor(() => expect(mockedSuggest).toHaveBeenCalledWith(RISK_A));
  });

  it("cadastrar à mão leva com returnTo codificado de volta à análise", () => {
    renderWizard();

    const href = screen
      .getByRole("link", { name: "Cadastrar medida à mão" })
      .getAttribute("href");
    const expectedReturn = `/ges/${GES_ID}/analyze?risk=${RISK_A}`;
    expect(href).toBe(
      `/risks/${RISK_A}/control-measures/new?returnTo=${encodeURIComponent(expectedReturn)}`,
    );
    expect(href).toBe(manualMeasureHref(GES_ID, RISK_A));
  });

  it("pular leva ao próximo id sem gravar", () => {
    renderWizard();

    expect(screen.getByRole("link", { name: "Pular este risco" })).toHaveAttribute(
      "href",
      analyzeHref(GES_ID, RISK_B),
    );
    expect(mockedAccept).not.toHaveBeenCalled();
  });

  it("sem próximo risco troca o pular por Continuar depois", () => {
    renderWizard({ nextId: null });

    expect(
      screen.queryByRole("link", { name: "Pular este risco" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continuar depois" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit`,
    );
  });

  it("depois de gravar as medidas vai ao próximo risco com o aviso", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    renderWizard();

    await openSuggestion();
    await screen.findByRole("group", { name: "V — EPI" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(afterMeasuresHref(GES_ID, RISK_A, RISK_B)),
    );
    expect(afterMeasuresHref(GES_ID, RISK_A, RISK_B)).toBe(
      `/ges/${GES_ID}/analyze?risk=${RISK_B}&saved=measures&prev=${RISK_A}`,
    );
  });

  it("sem próximo risco volta à fila do GES com o aviso de fim", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    renderWizard({ nextId: null, autoMeasures: true });

    await screen.findByRole("group", { name: "V — EPI" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        `/ges/${GES_ID}/analyze?saved=measures&prev=${RISK_A}`,
      ),
    );
  });

  it("mostra o aviso de gravação no topo da etapa", () => {
    renderWizard({ notice: "Análise de Ruído salva: Moderado. Agora, as medidas." });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Análise de Ruído salva: Moderado. Agora, as medidas.",
    );
  });

  it("sem aviso não mostra a linha de gravação", () => {
    renderWizard();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("cota esgotada mantém a mensagem e as saídas manuais", async () => {
    const error: ActionError = { code: "QUOTA_EXCEEDED", message: "cru" };
    mockedSuggest.mockResolvedValue({ ok: false, error });
    renderWizard();
    await openSuggestion();

    expect(await screen.findByText(aiFillErrorMessage(error))).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Cadastrar medida à mão" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pular este risco" })).toBeInTheDocument();
  });
});

describe("AnalyzeWizard — medidas que faltam completar", () => {
  const MEASURE_ID = "55555555-5555-4555-8555-555555555555";
  const PGR_BACK = "/pgr/44444444-4444-4444-8444-444444444444?tab=ges";
  const incomplete = [
    {
      id: MEASURE_ID,
      controlLevel: "ppe" as const,
      actionWhat: "Fornecer protetor",
      actionResponsible: null,
      actionDeadline: null,
    },
    {
      id: "66666666-6666-4666-8666-666666666666",
      controlLevel: "ppe" as const,
      actionWhat: null,
      actionResponsible: "Encarregado",
      actionDeadline: null,
    },
  ];

  it("risco com medida copiada sem responsável lista a medida com o link Completar", () => {
    renderWizard({ incompleteMeasures: incomplete });

    expect(screen.getByText("Medidas que faltam completar")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Completar medida" })).toHaveLength(2);
    expect(screen.getByText(/Fornecer protetor/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Cadastrar medida à mão" })).toHaveLength(
      1,
    );
  });

  it("o link Completar volta ao mesmo risco na etapa de medidas, sem auto nem saved", () => {
    renderWizard({ incompleteMeasures: incomplete });

    const href = screen
      .getAllByRole("link", { name: "Completar medida" })[0]
      .getAttribute("href");
    const url = new URL(href ?? "", "http://x.invalid");
    expect(url.pathname).toBe(`/risks/${RISK_A}/control-measures/${MEASURE_ID}/edit`);
    expect(url.searchParams.get("returnTo")).toBe(analyzeHref(GES_ID, RISK_A));
    expect(href).not.toContain("auto");
    expect(href).not.toContain("saved");
  });

  it("o link Completar preserva o returnTo do assistente", () => {
    renderWizard({ incompleteMeasures: incomplete, returnTo: PGR_BACK });

    const href = screen
      .getAllByRole("link", { name: "Completar medida" })[0]
      .getAttribute("href");
    expect(href).toBe(completeMeasureHref(GES_ID, RISK_A, MEASURE_ID, PGR_BACK));
    const back = new URL(href ?? "", "http://x.invalid").searchParams.get("returnTo");
    expect(back).toBe(
      `${analyzeHref(GES_ID, RISK_A)}&returnTo=${encodeURIComponent(PGR_BACK)}`,
    );
  });

  it("cada medida diz o que falta e o bloco explica que a IA não completa", () => {
    renderWizard({ incompleteMeasures: incomplete });

    expect(screen.getByText("Falta responsável e prazo")).toBeInTheDocument();
    expect(screen.getByText("Falta prazo")).toBeInTheDocument();
    expect(
      screen.getByText(
        /A IA pgr-e não preenche o responsável; o prazo vem do padrão do sistema/,
      ),
    ).toBeInTheDocument();
  });

  it("com medidas a completar a IA não abre sozinha depois da análise", async () => {
    renderWizard({ autoMeasures: true, incompleteMeasures: incomplete });

    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockedSuggest).not.toHaveBeenCalled();
  });

  it("medidas da IA salvas num risco com medidas a completar ficam no mesmo risco", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    renderWizard({ incompleteMeasures: incomplete });

    await openSuggestion();
    await screen.findByRole("group", { name: "V — EPI" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(afterMeasuresHref(GES_ID, RISK_A, RISK_A)),
    );
  });

  it("sem medidas incompletas não mostra o bloco", () => {
    renderWizard();

    expect(screen.queryByText("Medidas que faltam completar")).not.toBeInTheDocument();
  });
});

describe("navegação da fila", () => {
  const queue = [queueItem(RISK_A, "analysis"), queueItem(RISK_B, "measures")];

  it("o próximo é o seguinte, ou volta ao primeiro que não é o atual", () => {
    expect(nextQueueId(queue, 0)).toBe(RISK_B);
    expect(nextQueueId(queue, 1)).toBe(RISK_A);
    expect(nextQueueId(queue.slice(0, 1), 0)).toBeNull();
  });

  it("o título do risco cai para a descrição sem perigo", () => {
    expect(riskTitle("Ruído", "Descrição")).toBe("Ruído");
    expect(riskTitle(null, "Descrição")).toBe("Descrição");
    expect(riskTitle("  ", "Descrição")).toBe("Descrição");
  });

  it("monta os avisos de gravação", () => {
    expect(analysisSavedMessage("Ruído", "moderate", " Agora, as medidas.")).toBe(
      "Análise de Ruído salva: Moderado. Agora, as medidas.",
    );
    expect(analysisSavedMessage("Ruído", null, " Agora, as medidas.")).toBe(
      "Análise de Ruído salva. Agora, as medidas.",
    );
    expect(analysisSavedMessage("Ruído", "moderate", "")).toBe(
      "Análise de Ruído salva: Moderado.",
    );
    expect(analysisSavedMessage("Ruído", null, "")).toBe("Análise de Ruído salva.");
    expect(measuresSavedMessage("Ruído", "Ruído", true)).toBe(
      "Medidas de Ruído salvas. Falta completar as medidas abaixo.",
    );
    expect(measuresSavedMessage("Ruído", "Calor")).toBe(
      "Medidas de Ruído salvas. Próximo: Calor.",
    );
    expect(measuresSavedMessage("Ruído", null)).toBe("Medidas de Ruído salvas.");
  });

  it("resolve o risco atual, o próximo, o aviso e a geração pedida pela URL", () => {
    expect(resolveWizardState(queue, {})).toEqual({
      item: queue[0],
      nextId: RISK_B,
      saved: null,
      autoMeasures: false,
    });
    expect(
      resolveWizardState(queue, {
        risk: RISK_B,
        saved: "analysis",
        prev: RISK_B,
        auto: "1",
      }),
    ).toEqual({
      item: queue[1],
      nextId: RISK_A,
      saved: { step: "analysis", prevId: RISK_B },
      autoMeasures: true,
    });
    expect(
      resolveWizardState(queue, { risk: RISK_A, auto: "1", prev: RISK_A }).autoMeasures,
    ).toBe(false);
    expect(
      resolveWizardState(queue, { risk: RISK_B, auto: "1", prev: RISK_A }).autoMeasures,
    ).toBe(false);
    expect(resolveWizardState(queue, { saved: "outra", prev: RISK_A }).saved).toBeNull();
    expect(resolveWizardState(queue, { saved: "measures" }).saved).toBeNull();
    expect(resolveWizardState([], { saved: "measures", prev: RISK_A })).toEqual({
      item: undefined,
      nextId: null,
      saved: { step: "measures", prevId: RISK_A },
      autoMeasures: false,
    });
  });

  it("depois da análise diz o que vem: medidas, completar medidas ou o próximo risco", () => {
    const incompleteItem = {
      ...queueItem(RISK_A, "measures"),
      coverage: "incomplete" as const,
    };
    expect(analysisFollowUp(queueItem(RISK_A, "measures"), RISK_A)).toBe(
      " Agora, as medidas.",
    );
    expect(analysisFollowUp(incompleteItem, RISK_A)).toBe(" Agora, complete as medidas.");
    expect(analysisFollowUp(queueItem(RISK_B, "measures"), RISK_A)).toBe(
      " Próximo: Ruído.",
    );
    expect(analysisFollowUp(undefined, RISK_A)).toBe("");
  });

  it("lê só as etapas conhecidas da URL", () => {
    expect(parseSavedStep("analysis")).toBe("analysis");
    expect(parseSavedStep("measures")).toBe("measures");
    expect(parseSavedStep("outra")).toBeNull();
    expect(parseSavedStep(undefined)).toBeNull();
    expect(afterMeasuresHref(GES_ID, RISK_A, null)).toBe(
      `/ges/${GES_ID}/analyze?saved=measures&prev=${RISK_A}`,
    );
  });

  it("o returnTo da análise passa pelo safeReturnTo com a query string", () => {
    const value = `/ges/${GES_ID}/analyze?risk=${RISK_A}`;
    expect(safeReturnTo(value)).toBe(value);
    expect(safeReturnTo(encodeURIComponent(value))).toBeNull();
  });
});

describe("AnalyzeWizard — vindo do PGR", () => {
  const PGR_BACK = "/pgr/44444444-4444-4444-8444-444444444444?tab=ges";
  const keep = `returnTo=${encodeURIComponent(PGR_BACK)}`;

  it("pular, continuar depois e cadastrar à mão mantêm a volta ao PGR", () => {
    const { unmount } = renderWizard({ returnTo: PGR_BACK });

    expect(screen.getByRole("link", { name: "Pular este risco" })).toHaveAttribute(
      "href",
      `${analyzeHref(GES_ID, RISK_B)}&${keep}`,
    );
    const manual = new URL(
      screen.getByRole("link", { name: "Cadastrar medida à mão" }).getAttribute("href") ??
        "",
      "http://x.invalid",
    );
    expect(manual.searchParams.get("returnTo")).toBe(
      `${analyzeHref(GES_ID, RISK_A)}&${keep}`,
    );
    unmount();

    renderWizard({ returnTo: PGR_BACK, nextId: null });
    expect(screen.getByRole("link", { name: "Continuar depois" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?${keep}`,
    );
  });

  it("gravar a análise e as medidas segue no assistente sem perder a volta ao PGR", async () => {
    mockedCreate.mockResolvedValue({ ok: true, data: assessmentRow(RISK_A) });
    const user = userEvent.setup();
    renderWizard({
      returnTo: PGR_BACK,
      item: queueItem(RISK_A, "analysis"),
      assessment: null,
    });

    await user.click(screen.getByRole("button", { name: "Salvar e seguir" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        `${afterAnalysisHref(GES_ID, RISK_A)}&${keep}`,
      ),
    );
    expect(afterMeasuresHref(GES_ID, RISK_A, null, PGR_BACK)).toBe(
      `/ges/${GES_ID}/analyze?saved=measures&prev=${RISK_A}&${keep}`,
    );
    expect(withoutAutoHref(GES_ID, RISK_A, PGR_BACK)).toBe(
      `${withoutAutoHref(GES_ID, RISK_A)}&${keep}`,
    );
  });
});
