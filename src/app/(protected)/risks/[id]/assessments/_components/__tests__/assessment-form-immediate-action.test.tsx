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

import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  createRiskAssessmentAction,
  updateRiskAssessmentAction,
} from "@/shared/server/actions/pgr/risk-assessments";
import type { RiskAssessment } from "@/shared/domains/pgr/control-measure";

import { AssessmentForm, type AssessmentFormInitial } from "../assessment-form";

const RISK_ID = "11111111-1111-4111-8111-111111111111";
const ASSESSMENT_ID = "22222222-2222-4222-8222-222222222222";

const BANDS = [
  { classification: "trivial" as const, maxLevel: 4 },
  { classification: "moderate" as const, maxLevel: 9 },
  { classification: "substantial" as const, maxLevel: 16 },
  { classification: "intolerable" as const, maxLevel: 25 },
];

const mockedCreate = jest.mocked(createRiskAssessmentAction);
const mockedUpdate = jest.mocked(updateRiskAssessmentAction);

const saved: RiskAssessment = {
  id: ASSESSMENT_ID,
  orgId: "org_a",
  riskId: RISK_ID,
  criterion: "qualitative",
  probability: 5,
  severity: 5,
  riskLevel: 25,
  uncertaintyDegree: 0,
  toleranceLimit: null,
  result: "intolerable",
  evaluationMethod: null,
  measuredValue: null,
  measuredUnit: null,
  toleranceLimitValue: null,
  nr09Conclusion: null,
  activityInProgress: null,
  immediateAction: "activity_stopped",
  immediateActionDescription: "Parada geral",
  assessedAt: "2026-11-20",
  pendingValidation: false,
  validatedAt: null,
  validatedBy: null,
  createdAt: new Date("2026-11-20T10:00:00Z"),
  updatedAt: new Date("2026-11-20T10:00:00Z"),
};

function renderForm(initial: AssessmentFormInitial = { assessedAt: "2026-11-20" }) {
  return render(
    <AssessmentForm
      riskId={RISK_ID}
      assessmentId={initial.immediateAction ? ASSESSMENT_ID : undefined}
      bands={BANDS}
      configured
      initial={initial}
    />,
  );
}

async function classify(
  user: ReturnType<typeof userEvent.setup>,
  probability: string,
  severity: string,
) {
  await user.selectOptions(screen.getByLabelText(/Probabilidade/), probability);
  await user.selectOptions(screen.getByLabelText(/Severidade/), severity);
}

beforeEach(() => {
  mockPush.mockReset();
  mockedCreate.mockReset();
  mockedUpdate.mockReset();
  mockedCreate.mockResolvedValue({ ok: true, data: saved });
  mockedUpdate.mockResolvedValue({ ok: true, data: saved });
});

describe("AssessmentForm — providência imediata", () => {
  it("risco moderado não mostra a pergunta nem o bloco", async () => {
    const user = userEvent.setup();
    renderForm();
    await classify(user, "3", "3");

    expect(screen.queryByLabelText(/A atividade já está em andamento/)).toBeNull();
    expect(screen.queryByLabelText(/Descreva a providência/)).toBeNull();
  });

  it("intolerável sem providência não chama a action e mostra o erro nos campos", async () => {
    const user = userEvent.setup();
    renderForm();
    await classify(user, "5", "5");

    expect(screen.queryByLabelText(/A atividade já está em andamento/)).toBeNull();
    expect(screen.getByLabelText(/Descreva a providência/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(
      (
        await screen.findAllByText(
          "Escolha paralisação da atividade ou medida provisória.",
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("Descreva a providência adotada.").length).toBeGreaterThan(
      0,
    );
  });

  it("intolerável com providência e descrição envia os campos", async () => {
    const user = userEvent.setup();
    renderForm();
    await classify(user, "5", "5");

    await user.selectOptions(screen.getByLabelText(/^Providência/), "activity_stopped");
    await user.type(screen.getByLabelText(/Descreva a paralisação/), "Parada geral");
    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedCreate.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        immediateAction: "activity_stopped",
        immediateActionDescription: "Parada geral",
      }),
    );
  });

  it("substancial pergunta se a atividade está em andamento e sem resposta não salva", async () => {
    const user = userEvent.setup();
    renderForm();
    await classify(user, "4", "4");

    expect(screen.getByLabelText(/A atividade já está em andamento/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Descreva a providência/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(
      (await screen.findAllByText("Informe se a atividade já está em andamento.")).length,
    ).toBeGreaterThan(0);
  });

  it("substancial com Não salva sem providência", async () => {
    const user = userEvent.setup();
    renderForm();
    await classify(user, "4", "4");

    await user.selectOptions(
      screen.getByLabelText(/A atividade já está em andamento/),
      "no",
    );
    expect(screen.queryByLabelText(/Descreva a providência/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedCreate.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        activityInProgress: false,
        immediateAction: "",
        immediateActionDescription: "",
      }),
    );
  });

  it("substancial com Sim fixa a medida provisória (sem escolha de uma opção só) e exige a descrição", async () => {
    const user = userEvent.setup();
    renderForm();
    await classify(user, "4", "4");

    await user.selectOptions(
      screen.getByLabelText(/A atividade já está em andamento/),
      "yes",
    );
    expect(screen.queryByLabelText(/^Providência/)).toBeNull();
    expect(screen.getByText("Providência: medida provisória")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Atividade em andamento: registre a medida provisória adotada até a medida definitiva.",
      ),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));
    expect(mockedCreate).not.toHaveBeenCalled();

    await user.type(
      screen.getByLabelText(/Descreva a medida provisória/),
      "Isolamento da área",
    );
    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedCreate.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        activityInProgress: true,
        immediateAction: "provisional_measure",
        immediateActionDescription: "Isolamento da área",
      }),
    );
  });

  it("na edição, os valores salvos vêm preenchidos", () => {
    renderForm({
      assessedAt: "2026-11-20",
      probability: 5,
      severity: 5,
      immediateAction: "activity_stopped",
      immediateActionDescription: "Parada geral",
    });

    expect(screen.getByLabelText(/^Providência/)).toHaveValue("activity_stopped");
    expect(screen.getByLabelText(/Descreva a paralisação/)).toHaveValue("Parada geral");
  });
});
