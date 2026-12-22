const mockPush = jest.fn();
const mockRefresh = jest.fn();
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

import type { ComponentProps } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { fillRiskAssessmentAction } from "@/shared/server/actions/pgr/ai-risk-assessment-fill";
import { AI_REVIEW_DISMISSED_KEY } from "@/shared/domains/platform/ai-review";
import type { FilledRiskAssessment } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type { RiskAssessment } from "@/shared/domains/pgr/control-measure";

import { AssessmentForm } from "../assessment-form";

const RISK_ID = "11111111-1111-4111-8111-111111111111";
const BADGE = "Preenchido pela IA pgr-e";

const mockedFill = jest.mocked(fillRiskAssessmentAction);
const mockedCreate = jest.mocked(createRiskAssessmentAction);

function renderForm(
  nr09Eligible = true,
  onSaved?: (assessment: RiskAssessment) => void,
  extra: Partial<ComponentProps<typeof AssessmentForm>> = {},
) {
  return render(
    <AssessmentForm
      riskId={RISK_ID}
      bands={[{ classification: "moderate", maxLevel: 25 }]}
      configured
      initial={{ assessedAt: "2026-11-20" }}
      nr09Eligible={nr09Eligible}
      onSaved={onSaved}
      {...extra}
    />,
  );
}

const savedAssessment: RiskAssessment = {
  id: "22222222-2222-4222-8222-222222222222",
  orgId: "org_a",
  riskId: RISK_ID,
  criterion: "qualitative",
  probability: 1,
  severity: 1,
  riskLevel: 1,
  uncertaintyDegree: 0,
  toleranceLimit: null,
  result: "trivial",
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

function aiFilled(assessment: FilledRiskAssessment) {
  mockedFill.mockResolvedValue({ ok: true, data: { assessment } });
}

const qualitative: FilledRiskAssessment = {
  criterion: "qualitative",
  probability: 4,
  severity: 3,
  evaluationMethod: null,
  justification: "Exposição habitual ao ruído da prensa.",
};

async function fillWithAi() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
  await waitFor(() => expect(screen.getByLabelText(/Probabilidade/)).toHaveValue("4"));
  return user;
}

describe("AssessmentForm — preencher com a IA pgr-e", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
    mockedFill.mockReset();
    mockedCreate.mockReset();
    mockedCreate.mockResolvedValue({
      ok: false,
      error: { code: "X", message: "falhou" },
    });
  });

  it("mostra o aviso obrigatório antes de gerar quando ele não foi dispensado", async () => {
    localStorage.clear();
    aiFilled(qualitative);
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(mockedFill).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Entendi, preencher" }));
    await waitFor(() => expect(mockedFill).toHaveBeenCalledWith(RISK_ID));
  });

  it("preenche critério, probabilidade e severidade, marca cada um e mostra a justificativa", async () => {
    aiFilled(qualitative);
    renderForm();

    await fillWithAi();

    expect(screen.getByLabelText(/Critério/)).toHaveValue("qualitative");
    expect(screen.getByLabelText(/Severidade/)).toHaveValue("3");
    expect(screen.getAllByText(BADGE)).toHaveLength(3);
    expect(screen.getByText(/Exposição habitual ao ruído da prensa/)).toBeInTheDocument();
  });

  it("no quantitativo preenche o método, mas nunca valor medido, limite nem conclusão", async () => {
    aiFilled({ ...qualitative, criterion: "quantitative", evaluationMethod: "NHO-01" });
    renderForm();

    await fillWithAi();

    expect(screen.getByLabelText(/Método de avaliação/)).toHaveValue("NHO-01");
    expect(screen.getByLabelText(/Valor medido/)).toHaveValue("");
    expect(screen.getByLabelText(/Limite de tolerância \(valor\)/)).toHaveValue("");
    expect(screen.getByLabelText(/Conclusão/)).toHaveValue("");
    expect(screen.getAllByText(BADGE)).toHaveLength(4);
  });

  it("tira a marca da IA do campo que o usuário editou", async () => {
    aiFilled(qualitative);
    renderForm();

    const user = await fillWithAi();
    await user.selectOptions(screen.getByLabelText(/Severidade/), "5");

    expect(screen.getAllByText(BADGE)).toHaveLength(2);
  });

  it("pede confirmação antes de salvar o que a IA preencheu e salva os valores revisados", async () => {
    aiFilled(qualitative);
    renderForm();

    const user = await fillWithAi();
    await user.selectOptions(screen.getByLabelText(/Severidade/), "5");
    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(
      screen.getByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedCreate).toHaveBeenCalledWith(
      RISK_ID,
      expect.objectContaining({
        criterion: "qualitative",
        probability: "4",
        severity: "5",
      }),
    );
  });

  it("salva direto quando nada foi preenchido pela IA", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).not.toBeInTheDocument();
  });

  it("com onSaved chama o callback depois de gravar e não navega", async () => {
    mockPush.mockClear();
    mockedCreate.mockResolvedValue({ ok: true, data: savedAssessment });
    const onSaved = jest.fn();
    const user = userEvent.setup();
    renderForm(true, onSaved);

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledWith(savedAssessment);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("sem secondaryAction e submitLabel mostra Cancelar e Criar avaliação", () => {
    renderForm();

    expect(screen.getByRole("link", { name: "Cancelar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Criar avaliação" })).toBeInTheDocument();
  });

  it("com assessmentId e sem submitLabel mostra Salvar alterações", () => {
    renderForm(true, undefined, { assessmentId: "22222222-2222-4222-8222-222222222222" });

    expect(screen.getByRole("button", { name: "Salvar alterações" })).toBeInTheDocument();
  });

  it("secondaryAction substitui o Cancelar e submitLabel o rótulo do botão", () => {
    renderForm(true, undefined, {
      secondaryAction: <a href="/pular">Pular este risco</a>,
      submitLabel: "Salvar análise e seguir",
    });

    expect(screen.getByRole("link", { name: "Pular este risco" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Cancelar" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Salvar análise e seguir" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Criar avaliação" }),
    ).not.toBeInTheDocument();
  });

  it("sem onSaved navega para a lista de avaliações do risco", async () => {
    mockPush.mockClear();
    mockedCreate.mockResolvedValue({ ok: true, data: savedAssessment });
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(`/risks/${RISK_ID}/assessments`),
    );
  });

  it("explica a cota mensal estourada", async () => {
    mockedFill.mockResolvedValue({
      ok: false,
      error: { code: "QUOTA_EXCEEDED", message: "cru" },
    });
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(await screen.findByText(/limite mensal/)).toBeInTheDocument();
  });

  it("avisa quando a IA não devolve avaliação", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { assessment: null } });
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(await screen.findByText(/não conseguiu preencher/)).toBeInTheDocument();
  });

  it("não usa campo nativo fora do design system", () => {
    const { container } = renderForm();
    expect(container.querySelectorAll("select:not(.appearance-none)")).toHaveLength(0);
    expect(container.querySelectorAll("textarea")).toHaveLength(0);
  });
});
