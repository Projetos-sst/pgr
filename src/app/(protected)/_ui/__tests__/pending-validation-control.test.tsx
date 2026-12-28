const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
}));
jest.mock("@/shared/server/actions/pgr/risk-assessments", () => ({
  confirmRiskAssessmentAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ergonomic-evaluations", () => ({
  confirmErgonomicEvaluationAction: jest.fn(),
}));

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { confirmErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ergonomic-evaluations";
import { confirmRiskAssessmentAction } from "@/shared/server/actions/pgr/risk-assessments";

import { PendingValidationControl } from "../pending-validation-control";

type Confirmed<Action extends (...args: never[]) => Promise<unknown>> = Extract<
  Awaited<ReturnType<Action>>,
  { ok: true }
>["data"];
type RiskAssessment = Confirmed<typeof confirmRiskAssessmentAction>;
type ErgonomicEvaluation = Confirmed<typeof confirmErgonomicEvaluationAction>;

const RISK_ID = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-01T12:00:00Z");

const confirmedAssessment: RiskAssessment = {
  id: ID,
  orgId: "org_a",
  riskId: RISK_ID,
  criterion: "qualitative",
  probability: 2,
  severity: 3,
  riskLevel: 6,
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
  assessedAt: "2026-12-01",
  pendingValidation: false,
  validatedAt: NOW,
  validatedBy: "user_a",
  createdAt: NOW,
  updatedAt: NOW,
};

const confirmedEvaluation: ErgonomicEvaluation = {
  id: ID,
  orgId: "org_a",
  riskId: RISK_ID,
  posture: null,
  postureNotes: null,
  movements: null,
  movementsNotes: null,
  physicalLoad: null,
  physicalLoadNotes: null,
  mentalLoad: null,
  mentalLoadNotes: null,
  workOrganization: null,
  workOrganizationNotes: null,
  physicalEnvironment: null,
  physicalEnvironmentNotes: null,
  method: null,
  responsible: null,
  assessedAt: "2026-12-01",
  notes: null,
  psychosocialCampaignId: null,
  pendingValidation: false,
  validatedAt: NOW,
  validatedBy: "user_a",
  createdAt: NOW,
  updatedAt: NOW,
};

const mockedConfirmAssessment = jest.mocked(confirmRiskAssessmentAction);
const mockedConfirmErgonomic = jest.mocked(confirmErgonomicEvaluationAction);

describe("PendingValidationControl", () => {
  beforeEach(() => {
    mockedConfirmAssessment.mockReset();
    mockedConfirmErgonomic.mockReset();
    mockRefresh.mockReset();
  });

  it("mostra o selo e o botão enquanto está pendente", () => {
    render(
      <PendingValidationControl kind="assessment" riskId={RISK_ID} id={ID} pending />,
    );
    expect(screen.getByText("Pendente de validação")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirmar avaliação" })).toBeEnabled();
  });

  it("some com o selo e o botão depois de confirmada", () => {
    render(
      <PendingValidationControl
        kind="assessment"
        riskId={RISK_ID}
        id={ID}
        pending={false}
      />,
    );
    expect(screen.queryByText("Pendente de validação")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirmar avaliação" }),
    ).not.toBeInTheDocument();
  });

  it("confirma a avaliação de risco pela ação e atualiza a página", async () => {
    mockedConfirmAssessment.mockResolvedValue({ ok: true, data: confirmedAssessment });
    render(
      <PendingValidationControl kind="assessment" riskId={RISK_ID} id={ID} pending />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirmar avaliação" }));
    await waitFor(() =>
      expect(mockedConfirmAssessment).toHaveBeenCalledWith(RISK_ID, ID),
    );
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
    expect(mockedConfirmErgonomic).not.toHaveBeenCalled();
  });

  it("recusada por falta da providência imediata, diz o que falta e leva direto à avaliação", async () => {
    mockedConfirmAssessment.mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message:
          "Risco substancial com atividade em andamento: registre uma medida provisória.",
        fields: { activityInProgress: "Informe se a atividade já está em andamento." },
      },
    });
    render(
      <PendingValidationControl
        kind="assessment"
        riskId={RISK_ID}
        id={ID}
        pending
        placement="row"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirmar avaliação" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Informe se a atividade já está em andamento.");
    expect(screen.getByRole("link", { name: "Preencher a providência" })).toHaveAttribute(
      "href",
      `/risks/${RISK_ID}/assessments/${ID}/edit`,
    );
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("outro erro mostra só a mensagem, sem link", async () => {
    mockedConfirmAssessment.mockResolvedValue({
      ok: false,
      error: { code: "NOT_FOUND", message: "Avaliação não encontrada." },
    });
    render(
      <PendingValidationControl kind="assessment" riskId={RISK_ID} id={ID} pending />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirmar avaliação" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Avaliação não encontrada.",
    );
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("confirma a avaliação ergonômica pela ação dela", async () => {
    mockedConfirmErgonomic.mockResolvedValue({ ok: true, data: confirmedEvaluation });
    render(
      <PendingValidationControl kind="ergonomic" riskId={RISK_ID} id={ID} pending />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirmar avaliação" }));
    await waitFor(() => expect(mockedConfirmErgonomic).toHaveBeenCalledWith(RISK_ID, ID));
    expect(mockedConfirmAssessment).not.toHaveBeenCalled();
  });

  it("mostra o erro e mantém o botão quando a ação falha", async () => {
    mockedConfirmAssessment.mockResolvedValue({
      ok: false,
      error: { code: "NOT_FOUND", message: "Avaliação não encontrada." },
    });
    render(
      <PendingValidationControl kind="assessment" riskId={RISK_ID} id={ID} pending />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Confirmar avaliação" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Avaliação não encontrada.",
    );
    expect(screen.getByRole("button", { name: "Confirmar avaliação" })).toBeEnabled();
  });
});
