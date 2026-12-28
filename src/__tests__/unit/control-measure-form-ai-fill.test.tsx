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
  const button = await screen.findByRole("button", { name: AI_FILL_LABEL });
  await act(async () => {
    fireEvent.click(button);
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
    expect(screen.getByText("Prazo padrão do sistema: 90 dias.")).toBeInTheDocument();

    fireEvent.change(field(/Prazo para execução/), { target: { value: "2026-04-01" } });
    expect(field(/Prazo para execução/)).toHaveValue("2026-04-01");
    expect(
      screen.queryByLabelText(/Justificativa da troca ou da remoção do prazo/),
    ).toBeNull();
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

  it("descarta a resposta e avisa quando o status muda durante a espera", async () => {
    const pendingCall = deferred();
    mockedFill.mockReturnValue(pendingCall.promise);
    renderForm();
    await clickFill();

    fireEvent.change(field(/Status da medida/), { target: { value: "maintain" } });
    await act(async () => {
      pendingCall.resolve(ok({ measure, suggestedDeadline: "2026-03-20" }));
    });

    expect(field(/Ação a implementar/)).toHaveValue("");
    expect(
      screen.getByText(/O nível ou o status mudou durante o preenchimento/),
    ).toBeInTheDocument();
  });

  it("risco trivial: não preenche o prazo e explica por quê", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: null }));
    renderForm({ riskClassification: "trivial" });
    await clickFill();

    expect(field(/Prazo para execução/)).toHaveValue("");
    expect(
      screen.getByText("Risco trivial: sem prazo. O risco continua no inventário."),
    ).toBeInTheDocument();
  });

  it("não pede confirmação quando só o prazo veio da regra de classificação", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: "2026-03-20" }));
    mockedCreate.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: "Teste" },
    });
    const { container } = renderForm({
      riskClassification: "substantial",
      initial: {
        controlLevel: "collective_protection",
        actionResponsible: "SESMT",
        actionWhat: "a",
        actionWhy: "b",
        actionHow: "c",
        actionTracking: "d",
        actionMeasurement: "e",
        monitoring: "f",
      },
    });
    await clickFill();
    expect(field(/Prazo para execução/)).toHaveValue("2026-03-20");

    await act(async () => {
      fireEvent.submit(container.querySelector("form") ?? container);
    });
    expect(screen.queryByText(AI_SAVE_TITLE)).not.toBeInTheDocument();
    expect(mockedCreate).toHaveBeenCalled();
  });

  it("sem campo para preencher, não chama a IA e explica", async () => {
    renderForm({
      initial: {
        controlLevel: "collective_protection",
        actionWhat: "a",
        actionWhy: "b",
        actionHow: "c",
        actionTracking: "d",
        actionMeasurement: "e",
        monitoring: "f",
        actionDeadline: "2026-06-01",
      },
    });
    await clickFill();
    expect(mockedFill).not.toHaveBeenCalled();
    expect(screen.getByText(/já têm texto seu/)).toBeInTheDocument();
  });

  it("risco sem prazo e plano todo escrito não gasta cota com a IA", async () => {
    renderForm({
      riskClassification: "trivial",
      initial: {
        controlLevel: "collective_protection",
        actionWhat: "a",
        actionWhy: "b",
        actionHow: "c",
        actionTracking: "d",
        actionMeasurement: "e",
        monitoring: "f",
      },
    });
    await clickFill();
    expect(mockedFill).not.toHaveBeenCalled();
    expect(screen.getByText(/já têm texto seu/)).toBeInTheDocument();
  });

  it("trocar o nível tira o resumo e a observação do preenchimento anterior", async () => {
    mockedFill.mockResolvedValue(
      ok({
        measure: { ...measure, justification: "Observação do nível III." },
        suggestedDeadline: "2026-03-20",
      }),
    );
    renderForm();
    await clickFill();
    expect(await screen.findByText("Observação do nível III.")).toBeInTheDocument();
    fireEvent.change(field(/Nível NR-01/), { target: { value: "administrative" } });
    expect(screen.queryByText("Observação do nível III.")).not.toBeInTheDocument();
    expect(screen.queryByText(/campo\(s\) preenchido\(s\)/)).not.toBeInTheDocument();
  });

  it("resume o que mudou junto do botão", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: "2026-03-20" }));
    renderForm();
    await clickFill();
    expect(
      await screen.findByText(
        /^6 campo\(s\) preenchido\(s\), prazo sugerido para 20\/03\/2026, medida marcada como aplicável\./,
      ),
    ).toBeInTheDocument();
  });

  it("mostra a observação da IA sobre nível mais eficaz", async () => {
    mockedFill.mockResolvedValue(
      ok({
        measure: { ...measure, justification: "Há nível mais eficaz: enclausurar." },
        suggestedDeadline: null,
      }),
    );
    renderForm();
    await clickFill();
    expect(screen.getByText("Há nível mais eficaz: enclausurar.")).toBeInTheDocument();
  });

  it("trocar o nível depois do preenchimento avisa e o novo preenchimento refaz só o que tem selo", async () => {
    mockedFill.mockResolvedValueOnce(ok({ measure, suggestedDeadline: "2026-03-20" }));
    renderForm();
    await clickFill();
    fireEvent.change(field(/Formas de acompanhamento/), {
      target: { value: "Meu acompanhamento" },
    });
    fireEvent.change(field(/Nível NR-01/), { target: { value: "administrative" } });
    expect(screen.getByText(/O plano foi sugerido para o nível/)).toBeInTheDocument();

    mockedFill.mockResolvedValueOnce(
      ok({
        measure: {
          ...measure,
          controlLevel: "administrative",
          actionWhat: "Rodízio de tarefas",
          actionTracking: "Outro acompanhamento",
        },
        suggestedDeadline: "2026-04-01",
      }),
    );
    await clickFill();
    expect(field(/Ação a implementar/)).toHaveValue("Rodízio de tarefas");
    expect(field(/Formas de acompanhamento/)).toHaveValue("Meu acompanhamento");
    expect(field(/Prazo para execução/)).toHaveValue("2026-04-01");
    expect(
      screen.queryByText(/O plano foi sugerido para o nível/),
    ).not.toBeInTheDocument();
  });

  it("sem medida devolvida: mostra a mensagem e não muda nada", async () => {
    mockedFill.mockResolvedValue(ok({ measure: null, suggestedDeadline: null }));
    renderForm();
    await clickFill();

    expect(
      await screen.findByText(
        "A IA não encontrou uma medida para este nível. Preencha manualmente ou tente outro nível.",
      ),
    ).toBeInTheDocument();
    expect(field(/Ação a implementar/)).toHaveValue("");
  });

  it("pede confirmação antes de salvar com selo de IA", async () => {
    mockedFill.mockResolvedValue(ok({ measure, suggestedDeadline: null }));
    mockedCreate.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: "Teste" },
    });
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
