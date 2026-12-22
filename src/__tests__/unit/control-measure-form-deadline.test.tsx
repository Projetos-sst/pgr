import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ControlMeasureForm } from "@/app/(protected)/risks/[id]/control-measures/_components/control-measure-form";
import {
  createControlMeasureAction,
  updateControlMeasureAction,
} from "@/shared/server/actions/pgr/control-measures";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/control-measures", () => ({
  createControlMeasureAction: jest.fn(),
  updateControlMeasureAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  listEmployeesAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { rows: [], total: 0 } }),
  searchEmployeeOptionsAction: jest
    .fn()
    .mockResolvedValue({ ok: true, data: { items: [], hasMore: false } }),
}));
jest.mock("@/shared/server/actions/pgr/ai-control-measures", () => ({
  fillControlMeasureAction: jest.fn(),
}));

const RISK_ID = "r0000000-0000-4000-8000-000000000001";
const MEASURE_ID = "m0000000-0000-4000-8000-000000000001";
const DEADLINE_LABEL = /Prazo para execução/;
const JUSTIFICATION_LABEL =
  /Justificativa da troca ou da remoção do prazo|Por que trocar/;

const mockedCreate = jest.mocked(createControlMeasureAction);
const mockedUpdate = jest.mocked(updateControlMeasureAction);

const BASE_INITIAL = {
  controlLevel: "collective_protection",
  applicable: true,
  actionWhat: "Enclausurar",
  actionHow: "Cabine",
  actionResponsible: "SESMT",
};

beforeEach(() => {
  mockedCreate.mockReset();
  mockedUpdate.mockReset();
  mockedCreate.mockResolvedValue({
    ok: false,
    error: { code: "X", message: "falhou" },
  });
  mockedUpdate.mockResolvedValue({
    ok: false,
    error: { code: "X", message: "falhou" },
  });
});

describe("ControlMeasureForm — prazo padrão e justificativa", () => {
  it("na criação preenche o prazo com a sugestão e mostra a dica da classificação", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={BASE_INITIAL}
        riskClassification="substantial"
        suggestedDeadline="2026-04-09"
      />,
    );

    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("2026-04-09");
    expect(
      screen.getByText("Prazo padrão do sistema: 30 dias. Data sugerida: 09/04/2026."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(JUSTIFICATION_LABEL)).toBeNull();
  });

  it("risco intolerável sugere hoje e mostra a dica de ação imediata", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={BASE_INITIAL}
        riskClassification="intolerable"
        suggestedDeadline="2026-03-10"
      />,
    );

    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("2026-03-10");
    expect(
      screen.getByText(
        "Risco intolerável: ação imediata (prazo padrão do sistema). Data sugerida: 10/03/2026.",
      ),
    ).toBeInTheDocument();
  });

  it("risco tolerável não sugere prazo e mostra a dica de revisão", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={BASE_INITIAL}
        riskClassification="tolerable"
        suggestedDeadline={null}
      />,
    );

    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("");
    expect(
      screen.getByText(
        "Risco tolerável: não exige controle novo; revise em até 180 dias.",
      ),
    ).toBeInTheDocument();
  });

  it("trocar o prazo na criação exige a justificativa e a envia", async () => {
    const user = userEvent.setup();
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={BASE_INITIAL}
        riskClassification="substantial"
        suggestedDeadline="2026-04-09"
      />,
    );

    fireEvent.change(screen.getByLabelText(DEADLINE_LABEL), {
      target: { value: "2026-05-20" },
    });
    expect(screen.getByLabelText(JUSTIFICATION_LABEL)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Criar medida" }));
    expect(mockedCreate).not.toHaveBeenCalled();
    expect(
      (
        await screen.findAllByText(
          "Informe a justificativa da troca ou da remoção do prazo.",
        )
      ).length,
    ).toBeGreaterThan(0);

    await user.type(screen.getByLabelText(JUSTIFICATION_LABEL), "Parada programada");
    await user.click(screen.getByRole("button", { name: "Criar medida" }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedCreate.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        actionDeadline: "2026-05-20",
        deadlineJustification: "Parada programada",
      }),
    );
  });

  it("voltar ao prazo sugerido some com a justificativa", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={BASE_INITIAL}
        riskClassification="substantial"
        suggestedDeadline="2026-04-09"
      />,
    );

    fireEvent.change(screen.getByLabelText(DEADLINE_LABEL), {
      target: { value: "2026-05-20" },
    });
    expect(screen.getByLabelText(JUSTIFICATION_LABEL)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(DEADLINE_LABEL), {
      target: { value: "2026-04-09" },
    });
    expect(screen.queryByLabelText(JUSTIFICATION_LABEL)).toBeNull();
  });

  it("na edição compara com o prazo salvo e mostra quando e por que foi alterado", async () => {
    const user = userEvent.setup();
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        measureId={MEASURE_ID}
        lockLevel
        initial={{
          ...BASE_INITIAL,
          actionDeadline: "2026-05-20",
          deadlineJustification: "Parada programada",
          deadlineChangedAt: new Date("2026-03-12T15:00:00Z"),
        }}
        riskClassification="substantial"
        suggestedDeadline="2026-04-09"
      />,
    );

    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("2026-05-20");
    expect(
      screen.getByText("Prazo alterado em 12/03/2026: Parada programada"),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(JUSTIFICATION_LABEL)).toBeNull();

    fireEvent.change(screen.getByLabelText(DEADLINE_LABEL), {
      target: { value: "2026-06-30" },
    });
    expect(screen.getByLabelText(JUSTIFICATION_LABEL)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it("mostra a data sugerida e volta a ela com Usar prazo padrão", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={BASE_INITIAL}
        riskClassification="substantial"
        suggestedDeadline="2026-04-09"
      />,
    );
    expect(screen.getByText(/Data sugerida: 09\/04\/2026/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Usar prazo padrão" })).toBeNull();

    fireEvent.change(screen.getByLabelText(DEADLINE_LABEL), {
      target: { value: "2026-05-20" },
    });
    expect(
      screen.getByLabelText(/^Por que trocar 09\/04\/2026 por 20\/05\/2026\?/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Usar prazo padrão" }));
    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("2026-04-09");
    expect(screen.queryByLabelText(JUSTIFICATION_LABEL)).toBeNull();
  });

  it("medida nova não aplicável não vem com prazo; marcar aplicável preenche o sugerido", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={{ ...BASE_INITIAL, applicable: false }}
        riskClassification="substantial"
        suggestedDeadline="2026-04-09"
      />,
    );
    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("");
    fireEvent.click(screen.getByLabelText("Medida aplicável a este risco"));
    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("2026-04-09");
    fireEvent.click(screen.getByLabelText("Medida aplicável a este risco"));
    expect(screen.getByLabelText(DEADLINE_LABEL)).toHaveValue("");
  });

  it("medida nova não aplicável sem prazo não pede justificativa", () => {
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        initial={{ ...BASE_INITIAL, applicable: false }}
        riskClassification="intolerable"
        suggestedDeadline="2026-03-10"
      />,
    );
    fireEvent.change(screen.getByLabelText(DEADLINE_LABEL), { target: { value: "" } });
    expect(screen.queryByLabelText(JUSTIFICATION_LABEL)).toBeNull();
  });

  it("apagar um prazo já salvo pede justificativa (antes salvava sem registro)", async () => {
    const user = userEvent.setup();
    render(
      <ControlMeasureForm
        riskId={RISK_ID}
        measureId={MEASURE_ID}
        lockLevel
        initial={{ ...BASE_INITIAL, applicable: false, actionDeadline: "2026-05-20" }}
        riskClassification="tolerable"
        suggestedDeadline={null}
      />,
    );

    fireEvent.change(screen.getByLabelText(DEADLINE_LABEL), { target: { value: "" } });
    expect(screen.getByLabelText(JUSTIFICATION_LABEL)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(mockedUpdate).not.toHaveBeenCalled();
    expect(
      screen.getAllByText("Informe a justificativa da troca ou da remoção do prazo.")
        .length,
    ).toBeGreaterThan(0);
  });
});
