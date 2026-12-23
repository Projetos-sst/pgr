const mockPush = jest.fn();
const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));
jest.mock("@/shared/server/actions/pgr/ergonomic-evaluations", () => ({
  createErgonomicEvaluationAction: jest.fn(),
  updateErgonomicEvaluationAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-ergonomic-evaluation-fill", () => ({
  fillErgonomicEvaluationAction: jest.fn(),
}));

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { createErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ergonomic-evaluations";
import { fillErgonomicEvaluationAction } from "@/shared/server/actions/pgr/ai-ergonomic-evaluation-fill";
import { AI_REVIEW_DISMISSED_KEY } from "@/shared/domains/platform/ai-review";
import {
  ERGONOMIC_FILL_FIELDS,
  type FilledErgonomicEvaluation,
} from "@/shared/domains/pgr/ai-ergonomic-evaluation-fill";

import {
  ErgonomicEvaluationForm,
  type ErgonomicEvaluationFormInitial,
} from "../ergonomic-evaluation-form";

const RISK_ID = "11111111-1111-4111-8111-111111111111";
const BADGE = "Preenchido pela IA pgr-e";

const mockedFill = jest.mocked(fillErgonomicEvaluationAction);
const mockedCreate = jest.mocked(createErgonomicEvaluationAction);

const filled: FilledErgonomicEvaluation = {
  method: "Checklist de Couto",
  notes: "Avaliar rodízio entre corte e montagem.",
  dimensions: [
    {
      dimension: "posture",
      adequacy: "inadequate",
      evidence: "flexão de tronco",
      note: "Observar flexão de tronco na bancada.",
    },
  ],
};

function renderForm(initial: Partial<ErgonomicEvaluationFormInitial> = {}) {
  return render(
    <ErgonomicEvaluationForm
      riskId={RISK_ID}
      initial={{ assessedAt: "2026-12-01", ...initial }}
      campaigns={[]}
      returnLabel="Postura"
    />,
  );
}

async function fillWithAi() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
  await waitFor(() => expect(mockedFill).toHaveBeenCalledWith(RISK_ID));
  return user;
}

describe("ErgonomicEvaluationForm — preencher com a IA pgr-e", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
    mockedFill.mockReset();
    mockedCreate.mockReset();
    mockPush.mockReset();
    mockedFill.mockResolvedValue({ ok: true, data: { evaluation: filled } });
    mockedCreate.mockResolvedValue({
      ok: false,
      error: { code: "X", message: "falhou" },
    });
  });

  it("mostra o aviso obrigatório antes de chamar a IA quando ele não foi dispensado", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(mockedFill).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Entendi, preencher" }));
    await waitFor(() => expect(mockedFill).toHaveBeenCalledWith(RISK_ID));
  });

  it("preenche método, dimensão, observação e recomendações e marca cada campo", async () => {
    renderForm();

    await fillWithAi();

    await waitFor(() =>
      expect(screen.getByLabelText("Método / instrumento")).toHaveValue(
        "Checklist de Couto",
      ),
    );
    expect(screen.getByLabelText(/^Postura/)).toHaveValue("inadequate");
    expect(screen.getByLabelText("Observação — postura")).toHaveValue(
      "Observar flexão de tronco na bancada.",
    );
    expect(screen.getByLabelText("Observações")).toHaveValue(
      "Avaliar rodízio entre corte e montagem.",
    );
    expect(screen.getByLabelText(/^Movimentos/)).toHaveValue("");
    expect(screen.getAllByText(BADGE)).toHaveLength(4);
  });

  it("o que a pessoa digita enquanto a IA responde não é apagado nem sobrescrito", async () => {
    let resolveFill: (
      value: Awaited<ReturnType<typeof fillErgonomicEvaluationAction>>,
    ) => void = () => {};
    mockedFill.mockReturnValue(
      new Promise((resolve) => {
        resolveFill = resolve;
      }),
    );
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    await user.type(screen.getByLabelText("Método / instrumento"), "REBA");
    await act(async () => resolveFill({ ok: true, data: { evaluation: filled } }));

    await waitFor(() =>
      expect(screen.getByLabelText("Observação — postura")).toHaveValue(
        "Observar flexão de tronco na bancada.",
      ),
    );
    expect(screen.getByLabelText("Método / instrumento")).toHaveValue("REBA");
  });

  it("não sobrescreve o que já estava preenchido", async () => {
    renderForm({ method: "RULA", posture: "adequate" });

    await fillWithAi();

    await waitFor(() => expect(screen.getAllByText(BADGE)).toHaveLength(1));
    expect(screen.getByLabelText("Método / instrumento")).toHaveValue("RULA");
    expect(screen.getByLabelText(/^Postura/)).toHaveValue("adequate");
    expect(screen.getByLabelText("Observação — postura")).toHaveValue("");
    expect(
      screen.getByText(/O que observar \(IA pgr-e, não é salvo\): Observar flexão/),
    ).toBeInTheDocument();
  });

  it("mostra o trecho do risco que sustenta o Inadequado e diz o que foi preenchido", async () => {
    renderForm();

    await fillWithAi();

    expect(
      await screen.findByText("Trecho do risco: “flexão de tronco”"),
    ).toBeInTheDocument();
    expect(screen.getByText(/A IA pgr-e preencheu 4 campo\(s\)/)).toBeInTheDocument();
  });

  it("orientação de dimensão sem Inadequado aparece como dica e não entra no campo", async () => {
    mockedFill.mockResolvedValue({
      ok: true,
      data: {
        evaluation: {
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
        },
      },
    });
    renderForm();

    await fillWithAi();

    expect(
      await screen.findByText(/não preencheu nenhum campo vazio\. Em 1 dimensão/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Observação — movimentos")).toHaveValue("");
    expect(screen.getByText(/Observe a repetição do corte\./)).toBeInTheDocument();
  });

  it("com todos os campos já preenchidos, o botão fica desabilitado e explica por quê", () => {
    const full = Object.fromEntries(ERGONOMIC_FILL_FIELDS.map((field) => [field, "x"]));
    renderForm(full);

    expect(screen.getByRole("button", { name: "Preencher com IA pgr-e" })).toBeDisabled();
    expect(screen.getByText(/já têm conteúdo/)).toBeInTheDocument();
  });

  it("tira a marca do campo que a pessoa editou", async () => {
    renderForm();
    const user = await fillWithAi();
    await waitFor(() => expect(screen.getAllByText(BADGE)).toHaveLength(4));

    await user.selectOptions(screen.getByLabelText(/^Postura/), "adequate");

    expect(screen.getAllByText(BADGE)).toHaveLength(3);
  });

  it("pede confirmação antes de salvar o que a IA preencheu e salva os valores revisados", async () => {
    renderForm();
    const user = await fillWithAi();
    await waitFor(() => expect(screen.getAllByText(BADGE)).toHaveLength(4));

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
        assessedAt: "2026-12-01",
        method: "Checklist de Couto",
        posture: "inadequate",
        postureNotes: "Observar flexão de tronco na bancada.",
        movements: "",
      }),
    );
  });

  it("salva direto quando a IA não preencheu nada", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole("button", { name: "Criar avaliação" }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
  });

  it("explica a cota mensal estourada sem mostrar o código", async () => {
    mockedFill.mockResolvedValue({
      ok: false,
      error: { code: "QUOTA_EXCEEDED", message: "QUOTA_EXCEEDED" },
    });
    renderForm();

    await fillWithAi();

    expect(await screen.findByText(/limite mensal/)).toBeInTheDocument();
    expect(screen.queryByText("QUOTA_EXCEEDED")).not.toBeInTheDocument();
  });

  it("avisa quando a IA não devolve nada aproveitável", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { evaluation: null } });
    renderForm();

    await fillWithAi();

    expect(await screen.findByText(/não conseguiu preencher/)).toBeInTheDocument();
  });

  it("não usa select nativo fora do design system", () => {
    const { container } = renderForm();
    expect(container.querySelectorAll("select:not(.appearance-none)")).toHaveLength(0);
  });
});
