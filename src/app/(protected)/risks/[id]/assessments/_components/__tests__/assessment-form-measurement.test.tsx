const mockPush = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  createRiskAssessmentAction: jest.fn(),
  updateRiskAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-assessment-fill", () => ({
  fillRiskAssessmentAction: jest.fn(),
}));

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";
import { fillRiskAssessmentAction } from "@/shared/server/actions/pgr/ai-risk-assessment-fill";
import { AI_REVIEW_DISMISSED_KEY } from "@/shared/domains/platform/ai-review";
import type { FilledRiskAssessment } from "@/shared/domains/pgr/ai-risk-assessment-fill";
import type { RiskAssessment } from "@/shared/domains/pgr/risk-assessment";

import { AssessmentForm, type AssessmentFormInitial } from "../assessment-form";

const RISK_ID = "11111111-1111-4111-8111-111111111111";
const BADGE = "Preenchido pela IA pgr-e";
const MEASURE_BUTTON = "Tenho resultado de medição";

const SAVED: RiskAssessment = {
  id: "22222222-2222-4222-8222-222222222222",
  orgId: "org_a",
  riskId: RISK_ID,
  criterion: "qualitative",
  probability: 1,
  severity: 1,
  riskLevel: 1,
  uncertaintyDegree: 0,
  toleranceLimit: null,
  result: null,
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
  createdAt: new Date("2026-11-20T00:00:00Z"),
  updatedAt: new Date("2026-11-20T00:00:00Z"),
};

const mockedFill = jest.mocked(fillRiskAssessmentAction);
const mockedCreate = jest.mocked(createRiskAssessmentAction);

function renderForm({
  nr09Eligible = true,
  initial = { assessedAt: "2026-11-20" },
  returnTo,
  startOnMeasurement,
}: {
  nr09Eligible?: boolean;
  initial?: AssessmentFormInitial;
  returnTo?: string | null;
  startOnMeasurement?: boolean;
} = {}) {
  return render(
    <AssessmentForm
      riskId={RISK_ID}
      bands={[{ classification: "moderate", maxLevel: 25 }]}
      configured
      initial={initial}
      nr09Eligible={nr09Eligible}
      returnTo={returnTo}
      startOnMeasurement={startOnMeasurement}
    />,
  );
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

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
  mockPush.mockReset();
  mockedFill.mockReset();
  mockedCreate.mockReset();
});

describe("AssessmentForm — atalho 'Tenho resultado de medição'", () => {
  it("muda o critério, abre o bloco NR-09 e foca o valor medido", async () => {
    const user = userEvent.setup();
    renderForm();

    expect(
      screen.getByText("Tem o resultado de uma medição (ruído, poeira, fumos)?"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Valor medido/)).toBeNull();

    await user.click(screen.getByRole("button", { name: MEASURE_BUTTON }));

    expect(screen.getByLabelText(/Critério/)).toHaveValue("quantitative");
    expect(screen.getByLabelText(/Valor medido/)).toHaveFocus();
    expect(screen.queryByRole("button", { name: MEASURE_BUTTON })).toBeNull();
  });

  it("conta como edição da pessoa: tira o selo de IA do critério", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { assessment: qualitative } });
    renderForm();

    const user = await fillWithAi();
    expect(screen.getAllByText(BADGE)).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: MEASURE_BUTTON }));

    expect(screen.getAllByText(BADGE)).toHaveLength(2);
  });

  it("ao chegar por 'Lançar medição', o cursor já está no valor medido (antes ficava no topo da página)", () => {
    renderForm({
      initial: { assessedAt: "2026-11-20", criterion: "quantitative" },
      startOnMeasurement: true,
    });
    expect(screen.getByLabelText(/Valor medido/)).toHaveFocus();
  });

  it("agente não elegível não mostra o atalho", () => {
    renderForm({ nr09Eligible: false });
    expect(screen.queryByRole("button", { name: MEASURE_BUTTON })).toBeNull();
  });

  it("critério quantitativo não mostra o atalho", () => {
    renderForm({ initial: { assessedAt: "2026-11-20", criterion: "quantitative" } });
    expect(screen.queryByRole("button", { name: MEASURE_BUTTON })).toBeNull();
    expect(screen.getByLabelText(/Valor medido/)).toBeInTheDocument();
  });
});

describe("AssessmentForm — preenchimento por IA com valor medido", () => {
  it("em 'Lançar medição' ainda sem valor, a IA não desfaz a escolha de medição (o bloco NR-09 sumia)", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { assessment: qualitative } });
    renderForm({
      initial: { assessedAt: "2026-11-20", criterion: "quantitative" },
      startOnMeasurement: true,
    });

    await fillWithAi();

    expect(screen.getByLabelText(/Critério/)).toHaveValue("quantitative");
    expect(screen.getByLabelText(/Valor medido/)).toBeInTheDocument();
    expect(screen.getAllByText(BADGE)).toHaveLength(2);
    expect(
      screen.getByText(/A IA pgr-e sugeriu o critério qualitativo/),
    ).toBeInTheDocument();
  });

  it("depois de 'Tenho resultado de medição', a IA também mantém o quantitativo", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { assessment: qualitative } });
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: MEASURE_BUTTON }));
    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    await waitFor(() => expect(screen.getByLabelText(/Probabilidade/)).toHaveValue("4"));

    expect(screen.getByLabelText(/Critério/)).toHaveValue("quantitative");
  });

  it("critério que a própria IA pôs em quantitativo pode voltar para qualitativo", async () => {
    mockedFill
      .mockResolvedValueOnce({
        ok: true,
        data: { assessment: { ...qualitative, criterion: "quantitative" } },
      })
      .mockResolvedValueOnce({ ok: true, data: { assessment: qualitative } });
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Critério/)).toHaveValue("quantitative"),
    );
    await user.click(
      await screen.findByRole("button", { name: "Preencher com IA pgr-e" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/Critério/)).toHaveValue("qualitative"),
    );
  });

  it("enquanto a IA preenche, critério e atalho de medição ficam travados (a resposta desfazia a troca)", async () => {
    let answer: (value: Awaited<ReturnType<typeof mockedFill>>) => void = () => {};
    mockedFill.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(screen.getByRole("button", { name: MEASURE_BUTTON })).toBeDisabled();
    expect(screen.getByLabelText(/Critério/)).toBeDisabled();
    answer({ ok: true, data: { assessment: qualitative } });
    await waitFor(() => expect(screen.getByLabelText(/Critério/)).toBeEnabled());
  });

  it("trocar o critério à mão apaga o aviso de critério mantido", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { assessment: qualitative } });
    const user = userEvent.setup();
    renderForm({
      initial: { assessedAt: "2026-11-20", criterion: "quantitative" },
      startOnMeasurement: true,
    });
    await fillWithAi();
    expect(
      screen.getByText(/A IA pgr-e sugeriu o critério qualitativo/),
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Critério/), "qualitative");
    await user.selectOptions(screen.getByLabelText(/Critério/), "quantitative");

    expect(screen.queryByText(/A IA pgr-e sugeriu o critério qualitativo/)).toBeNull();
  });

  it("no modo medição o botão diz 'Salvar medição'", () => {
    renderForm({
      initial: { assessedAt: "2026-11-20", criterion: "quantitative" },
      startOnMeasurement: true,
    });
    expect(screen.getByRole("button", { name: "Salvar medição" })).toBeInTheDocument();
  });

  it("com valor digitado, mantém o critério e aplica o resto", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { assessment: qualitative } });
    const user = userEvent.setup();
    renderForm({ initial: { assessedAt: "2026-11-20", criterion: "quantitative" } });

    await user.type(screen.getByLabelText(/Valor medido/), "90");
    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    await waitFor(() => expect(screen.getByLabelText(/Probabilidade/)).toHaveValue("4"));

    expect(screen.getByLabelText(/Critério/)).toHaveValue("quantitative");
    expect(screen.getByLabelText(/Severidade/)).toHaveValue("3");
    expect(screen.getByLabelText(/Valor medido/)).toHaveValue("90");
    expect(screen.getAllByText(BADGE)).toHaveLength(2);
  });
});

describe("AssessmentForm — volta depois de salvar", () => {
  it("salvar vai para o returnTo seguro", async () => {
    mockedCreate.mockResolvedValue({ ok: true, data: SAVED });
    const user = userEvent.setup();
    renderForm({ returnTo: "/pgr/p1?tab=consolidated" });

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith("/pgr/p1?tab=consolidated"),
    );
  });

  it("sem returnTo salvar volta para as avaliações do risco", async () => {
    mockedCreate.mockResolvedValue({ ok: true, data: SAVED });
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(`/risks/${RISK_ID}/assessments`),
    );
  });

  it("Cancelar também volta para o returnTo", () => {
    renderForm({ returnTo: "/pgr/p1?tab=consolidated" });
    expect(screen.getByRole("link", { name: "Cancelar" })).toHaveAttribute(
      "href",
      "/pgr/p1?tab=consolidated",
    );
  });
});
