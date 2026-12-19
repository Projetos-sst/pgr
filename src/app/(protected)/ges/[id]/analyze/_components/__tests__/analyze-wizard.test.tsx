const mockRefresh = jest.fn();
const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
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
import type { RiskAnalysisQueueItem } from "@/shared/domains/pgr/risk-analysis-queue";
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
import { analyzeHref, manualMeasureHref, nextQueueId } from "../queue-navigation";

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
    assessedAt: "2026-11-20",
    createdAt: new Date("2026-11-20T10:00:00Z"),
    updatedAt: new Date("2026-11-20T10:00:00Z"),
  };
}

function renderWizard(overrides: Partial<AnalyzeWizardProps> = {}) {
  const props: AnalyzeWizardProps = {
    gesId: GES_ID,
    item: queueItem(RISK_A, "measures"),
    risk: riskRow(RISK_A),
    assessment: assessmentRow(RISK_A),
    nextId: RISK_B,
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
  mockedSuggest.mockReset();
  mockedAccept.mockReset();
  mockedCreate.mockReset();
  mockedSuggest.mockResolvedValue({
    ok: true,
    data: {
      requiresResponsibleAndDeadline: false,
      existingLevels: [],
      suggestions: [
        { controlLevel: "ppe", actionWhat: "Fornecer protetor", actionHow: "Entregar" },
      ],
    },
  });
});

describe("AnalyzeWizard — etapa de análise", () => {
  it("mostra o formulário de avaliação", () => {
    renderWizard({ item: queueItem(RISK_A, "analysis"), assessment: null });

    expect(screen.getByRole("button", { name: "Criar avaliação" })).toBeInTheDocument();
    expect(screen.queryByText("Cadastrar medida à mão")).not.toBeInTheDocument();
  });

  it("depois de gravar atualiza a página e não navega", async () => {
    mockedCreate.mockResolvedValue({ ok: true, data: assessmentRow(RISK_A) });
    const user = userEvent.setup();
    renderWizard({ item: queueItem(RISK_A, "analysis"), assessment: null });

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("AnalyzeWizard — etapa de medidas", () => {
  it("mostra a classificação gravada e abre a sugestão uma única vez", async () => {
    renderWizard();

    expect(screen.getByText("Classificação vigente")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    await waitFor(() => expect(mockedSuggest).toHaveBeenCalledTimes(1));
    expect(mockedSuggest).toHaveBeenCalledWith(RISK_A);
  });

  it("cadastrar à mão leva com returnTo codificado de volta à análise", async () => {
    renderWizard();

    const href = screen
      .getByRole("link", { name: "Cadastrar medida à mão" })
      .getAttribute("href");
    const expectedReturn = `/ges/${GES_ID}/analyze?risk=${RISK_A}`;
    expect(href).toBe(
      `/risks/${RISK_A}/control-measures/new?returnTo=${encodeURIComponent(expectedReturn)}`,
    );
    expect(href).toBe(manualMeasureHref(GES_ID, RISK_A));
    await waitFor(() => expect(mockedSuggest).toHaveBeenCalled());
  });

  it("pular leva ao próximo id sem gravar", async () => {
    renderWizard();

    expect(screen.getByRole("link", { name: "Pular este risco" })).toHaveAttribute(
      "href",
      analyzeHref(GES_ID, RISK_B),
    );
    await waitFor(() => expect(mockedSuggest).toHaveBeenCalled());
    expect(mockedAccept).not.toHaveBeenCalled();
  });

  it("esconde o pular quando o risco é o único da fila", async () => {
    renderWizard({ nextId: null });

    expect(
      screen.queryByRole("link", { name: "Pular este risco" }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(mockedSuggest).toHaveBeenCalled());
  });

  it("depois de gravar as medidas mostra Próximo risco sem atualizar a página", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    renderWizard();

    await screen.findByRole("group", { name: "Medida 1" });
    expect(screen.queryByRole("link", { name: "Próximo risco" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    const next = await screen.findByRole("link", { name: "Próximo risco" });
    expect(next).toHaveAttribute("href", analyzeHref(GES_ID, RISK_B));
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: "Pular este risco" }),
    ).not.toBeInTheDocument();
  });

  it("sem outro risco na fila o Próximo risco leva ao fim", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    renderWizard({ nextId: null });

    await screen.findByRole("group", { name: "Medida 1" });
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    expect(await screen.findByRole("link", { name: "Próximo risco" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/analyze?done=1`,
    );
  });

  it("cota esgotada mantém a mensagem e as saídas manuais", async () => {
    const error: ActionError = { code: "QUOTA_EXCEEDED", message: "cru" };
    mockedSuggest.mockResolvedValue({ ok: false, error });
    renderWizard();

    expect(await screen.findByText(aiFillErrorMessage(error))).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Cadastrar medida à mão" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pular este risco" })).toBeInTheDocument();
  });
});

describe("navegação da fila", () => {
  const queue = [queueItem(RISK_A, "analysis"), queueItem(RISK_B, "measures")];

  it("o próximo é o seguinte, ou volta ao primeiro que não é o atual", () => {
    expect(nextQueueId(queue, 0)).toBe(RISK_B);
    expect(nextQueueId(queue, 1)).toBe(RISK_A);
    expect(nextQueueId(queue.slice(0, 1), 0)).toBeNull();
  });

  it("o returnTo da análise passa pelo safeReturnTo com a query string", () => {
    const value = `/ges/${GES_ID}/analyze?risk=${RISK_A}`;
    expect(safeReturnTo(value)).toBe(value);
    expect(safeReturnTo(encodeURIComponent(value))).toBeNull();
  });
});
