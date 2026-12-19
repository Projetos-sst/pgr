import { act, fireEvent, render, screen } from "@testing-library/react";

import { ControlMeasureForm } from "@/app/(protected)/risks/[id]/control-measures/_components/control-measure-form";
import {
  AI_FILL_LABEL,
  AI_FILLED_LABEL,
  AI_REVIEW_DISMISSED_KEY,
  AI_SAVE_TITLE,
} from "@/shared/domains/platform/ai-review";
import { fillControlMeasureAction } from "@/shared/server/actions/pgr/ai-control-measures";
import { createControlMeasureAction } from "@/shared/server/actions/pgr/control-measures";
import type { ActionResult } from "@/shared/server/result";
import type { ControlMeasureFillResult } from "@/shared/server/pgr/ai-control-measure-fill-core";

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

const mockedFill = jest.mocked(fillControlMeasureAction);
const mockedCreate = jest.mocked(createControlMeasureAction);

const measure: ControlMeasureFillResult["measure"] = {
  controlLevel: "collective_protection",
  actionWhat: "Enclausurar a prensa",
  actionWhy: "Reduzir o ruído na fonte",
  actionHow: "Instalar cabine acústica",
  actionTracking: "Inspeção mensal",
  actionMeasurement: "Dosimetria semestral",
  monitoring: "Revisão anual",
};

function ok(data: ControlMeasureFillResult): ActionResult<ControlMeasureFillResult> {
  return { ok: true, data };
}

function deferred() {
  let resolve: (value: ActionResult<ControlMeasureFillResult>) => void = () => {};
  const promise = new Promise<ActionResult<ControlMeasureFillResult>>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderForm(props: Partial<Parameters<typeof ControlMeasureForm>[0]> = {}) {
  return render(
    <ControlMeasureForm
      riskId={RISK_ID}
      initial={{ controlLevel: "collective_protection", status: "introduced" }}
      riskClassification="moderate"
      {...props}
    />,
  );
}

async function clickFill() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: AI_FILL_LABEL }));
  });
}

const field = (label: RegExp) => screen.getByLabelText(label);

beforeEach(() => {
  localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
  mockedFill.mockReset();
  mockedCreate.mockReset();
});

describe("formulário de medida — Preencher com IA pgr-e", () => {
  it("preenche só os campos vazios e mostra o selo", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: "2026-03-20" }));
    renderForm({
      initial: { controlLevel: "collective_protection", actionHow: "Meu texto" },
    });
    await clickFill();

    expect(field(/Ação a implementar/)).toHaveValue("Enclausurar a prensa");
    expect(field(/Como será implementada/)).toHaveValue("Meu texto");
    expect(field(/Formas de acompanhamento/)).toHaveValue("Inspeção mensal");
    expect(screen.getAllByText(AI_FILLED_LABEL)).toHaveLength(5);
    expect(mockedFill).toHaveBeenCalledWith(
      RISK_ID,
      expect.objectContaining({
        controlLevel: "collective_protection",
        actionHow: "Meu texto",
      }),
    );
  });

  it("marca 'Medida aplicável' em medida nova", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: null }));
    renderForm({ riskClassification: null });
    await clickFill();
    expect(screen.getByRole("checkbox")).toBeChecked();
  });

  it("não sobrescreve o que foi digitado durante a espera", async () => {
    const pendingCall = deferred();
    mockedFill.mockReturnValue(pendingCall.promise);
    renderForm();
    await clickFill();

    fireEvent.change(field(/Como será implementada/), {
      target: { value: "Digitado na espera" },
    });
    await act(async () => {
      pendingCall.resolve(ok({ measure, suggestedDeadline: null }));
    });

    expect(field(/Como será implementada/)).toHaveValue("Digitado na espera");
    expect(field(/Ação a implementar/)).toHaveValue("Enclausurar a prensa");
  });

  it("preenche o prazo sugerido, mostra o aviso e deixa editar", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: "2026-03-20" }));
    renderForm();
    await clickFill();

    expect(field(/Prazo para execução/)).toHaveValue("2026-03-20");
    expect(
      screen.getByText(/Prazo sugerido pela classificação do risco \(moderado\)/),
    ).toBeInTheDocument();

    fireEvent.change(field(/Prazo para execução/), { target: { value: "2026-04-01" } });
    expect(field(/Prazo para execução/)).toHaveValue("2026-04-01");
  });

  it("não troca um prazo já preenchido", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: "2026-03-20" }));
    renderForm({
      initial: { controlLevel: "collective_protection", actionDeadline: "2026-06-01" },
    });
    await clickFill();
    expect(field(/Prazo para execução/)).toHaveValue("2026-06-01");
  });

  it("sem avaliação: não preenche o prazo e avisa", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: null }));
    renderForm({ riskClassification: null });
    await clickFill();

    expect(field(/Prazo para execução/)).toHaveValue("");
    expect(
      screen.getByText("Prazo não sugerido: o risco ainda não tem avaliação."),
    ).toBeInTheDocument();
  });

  it("descarta a resposta quando o nível muda durante a espera", async () => {
    const pendingCall = deferred();
    mockedFill.mockReturnValue(pendingCall.promise);
    renderForm();
    await clickFill();

    fireEvent.change(field(/Nível NR-01/), { target: { value: "ppe" } });
    await act(async () => {
      pendingCall.resolve(ok({ measure, suggestedDeadline: "2026-03-20" }));
    });

    expect(field(/Ação a implementar/)).toHaveValue("");
    expect(field(/Prazo para execução/)).toHaveValue("");
    expect(screen.queryByText(AI_FILLED_LABEL)).not.toBeInTheDocument();
  });

  it("sem medida devolvida: mostra a mensagem e não muda nada", async () => {
    mockedFill.mockResolvedValue(ok({ measure: null, suggestedDeadline: null }));
    renderForm();
    await clickFill();

    expect(
      screen.getByText(
        "A IA não encontrou uma medida para este nível. Preencha manualmente ou tente outro nível.",
      ),
    ).toBeInTheDocument();
    expect(field(/Ação a implementar/)).toHaveValue("");
  });

  it("pede confirmação antes de salvar com selo de IA", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: null }));
    mockedCreate.mockResolvedValue({ ok: true, data: { id: "m1" } });
    const { container } = renderForm({ riskClassification: null });
    await clickFill();

    await act(async () => {
      fireEvent.submit(container.querySelector("form") ?? container);
    });
    expect(screen.getByText(AI_SAVE_TITLE)).toBeInTheDocument();
    expect(mockedCreate).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirmar e salvar" }));
    });
    expect(mockedCreate).toHaveBeenCalledWith(
      RISK_ID,
      expect.objectContaining({
        controlLevel: "collective_protection",
        actionWhat: "Enclausurar a prensa",
      }),
    );
  });

  it("o selo some quando a pessoa edita o campo", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: null }));
    renderForm();
    await clickFill();
    expect(screen.getAllByText(AI_FILLED_LABEL)).toHaveLength(6);

    fireEvent.change(field(/Monitoramento/), { target: { value: "Outro" } });
    expect(screen.getAllByText(AI_FILLED_LABEL)).toHaveLength(5);
  });
});
