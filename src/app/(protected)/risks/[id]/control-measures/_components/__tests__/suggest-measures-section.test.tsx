const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: mockRefresh }),
}));
jest.mock("@/shared/server/actions/pgr/ai-control-measures", () => ({
  suggestControlMeasures: jest.fn(),
  acceptSuggestedControlMeasures: jest.fn(),
}));

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  acceptSuggestedControlMeasures,
  suggestControlMeasures,
} from "@/shared/server/actions/pgr/ai-control-measures";
import { AI_REVIEW_DISMISSED_KEY } from "@/shared/domains/platform/ai-review";

import { SuggestMeasuresSection } from "../suggest-measures-section";

const RISK_ID = "11111111-1111-1111-1111-1111111111d1";
const mockedSuggest = jest.mocked(suggestControlMeasures);
const mockedAccept = jest.mocked(acceptSuggestedControlMeasures);

function okSuggestions(requiresResponsibleAndDeadline = false, suggestedDeadline = null) {
  mockedSuggest.mockResolvedValue({
    ok: true,
    data: {
      requiresResponsibleAndDeadline,
      suggestedDeadline,
      suggestions: [
        {
          controlLevel: "collective_protection",
          actionWhat: "Enclausurar o compressor",
          actionWhy: "Reduzir o ruído na fonte",
          actionHow: "Instalar cabine acústica",
          monitoring: "Dosimetria semestral",
          justification: "Controle coletivo antes do EPI",
        },
        {
          controlLevel: "ppe",
          actionWhat: "Fornecer protetor auricular",
          actionHow: "Entregar com ficha de EPI",
        },
      ],
    },
  });
}

async function generate(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
  const [first] = await screen.findAllByRole("group");
  return first;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
  mockedSuggest.mockReset();
  mockedAccept.mockReset();
});

describe("SuggestMeasuresSection — preenchimento de medidas pela IA", () => {
  it("mostra o aviso antes de preencher e só chama a IA depois do aceite", async () => {
    localStorage.clear();
    okSuggestions();
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    expect(mockedSuggest).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Entendi, preencher" }));
    expect(
      await screen.findByRole("group", {
        name: "III — Controles de Engenharia (Proteção Coletiva)",
      }),
    ).toBeInTheDocument();
    expect(mockedSuggest).toHaveBeenCalledWith(RISK_ID);
  });

  it("abre cada medida como cartão editável já preenchido e marcado como da IA", async () => {
    okSuggestions();
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    const first = await generate(user);
    expect(within(first).getByLabelText(/Nível de controle/)).toHaveValue(
      "collective_protection",
    );
    expect(within(first).getByLabelText(/O que será feito/)).toHaveValue(
      "Enclausurar o compressor",
    );
    expect(within(first).getByLabelText(/Por que/)).toHaveValue(
      "Reduzir o ruído na fonte",
    );
    expect(within(first).getByLabelText(/Como/)).toHaveValue("Instalar cabine acústica");
    expect(within(first).getByLabelText(/Monitoramento/)).toHaveValue(
      "Dosimetria semestral",
    );
    expect(screen.getAllByText("Preenchido pela IA pgr-e")).toHaveLength(2);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(
      within(within(first).getByLabelText(/Nível de controle/)).getByRole("option", {
        name: /Eliminação/,
      }),
    ).toBeInTheDocument();
  });

  it("aceita dois cartões no mesmo nível", async () => {
    mockedSuggest.mockResolvedValue({
      ok: true,
      data: {
        requiresResponsibleAndDeadline: false,
        suggestedDeadline: null,
        suggestions: [
          { controlLevel: "ppe", actionWhat: "Fornecer protetor", actionHow: "Entregar" },
          { controlLevel: "ppe", actionWhat: "Fornecer abafador", actionHow: "Entregar" },
        ],
      },
    });
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 2 } });
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    await generate(user);
    expect(screen.getByRole("group", { name: "V — EPI · 1 de 2" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "V — EPI · 2 de 2" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));
    await waitFor(() => expect(mockedAccept).toHaveBeenCalledTimes(1));
    expect(mockedAccept.mock.calls[0]?.[1].suggestions).toHaveLength(2);
  });

  it("dois cliques em Confirmar e salvar gravam o lote uma vez só (regressão #223)", async () => {
    okSuggestions();
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 2 } });
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    await generate(user);
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    const confirm = screen.getByRole("button", { name: "Confirmar e salvar" });
    act(() => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });

    await waitFor(() => expect(mockedAccept).toHaveBeenCalledTimes(1));
  });

  it("só salva depois da confirmação e envia os valores editados sem os removidos", async () => {
    okSuggestions();
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    const first = await generate(user);
    const what = within(first).getByLabelText(/O que será feito/);
    await user.clear(what);
    await user.type(what, "Enclausurar revisado");
    await user.click(
      within(screen.getByRole("group", { name: "V — EPI" })).getByRole("button", {
        name: "Remover",
      }),
    );

    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    expect(mockedAccept).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() => expect(mockedAccept).toHaveBeenCalledTimes(1));
    expect(mockedAccept).toHaveBeenCalledWith(RISK_ID, {
      suggestions: [
        {
          controlLevel: "collective_protection",
          actionWhat: "Enclausurar revisado",
          actionWhy: "Reduzir o ruído na fonte",
          actionHow: "Instalar cabine acústica",
          monitoring: "Dosimetria semestral",
          justification: "Controle coletivo antes do EPI",
          actionResponsible: "",
          actionDeadline: "",
          deadlineJustification: "",
        },
      ],
    });
    expect(await screen.findByText(/1 medida\(s\) salva\(s\)/)).toBeInTheDocument();
  });

  it("já traz o prazo padrão e só pede justificativa quando a pessoa troca", async () => {
    mockedSuggest.mockResolvedValue({
      ok: true,
      data: {
        requiresResponsibleAndDeadline: true,
        suggestedDeadline: "2026-04-09",
        suggestions: [
          { controlLevel: "ppe", actionWhat: "Fornecer protetor", actionHow: "Entregar" },
        ],
      },
    });
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    const first = await generate(user);
    expect(within(first).getByLabelText(/Prazo/)).toHaveValue("2026-04-09");
    expect(
      within(first).queryByLabelText(/Justificativa da troca ou da remoção do prazo/),
    ).not.toBeInTheDocument();

    await user.type(within(first).getByLabelText(/Responsável/), "SESMT");
    fireEvent.change(within(first).getByLabelText(/Prazo/), {
      target: { value: "2026-05-20" },
    });
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    expect(mockedAccept).not.toHaveBeenCalled();
    expect(
      within(first).getByText("Informe a justificativa da troca ou da remoção do prazo."),
    ).toBeInTheDocument();

    await user.type(
      within(first).getByLabelText(/Justificativa da troca ou da remoção do prazo/),
      "Parada programada",
    );
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));
    await waitFor(() => expect(mockedAccept).toHaveBeenCalledTimes(1));
    expect(mockedAccept.mock.calls[0]?.[1].suggestions[0]).toEqual(
      expect.objectContaining({
        actionDeadline: "2026-05-20",
        deadlineJustification: "Parada programada",
      }),
    );
  });

  it("risco moderado+: cobra responsável e prazo no cartão antes de pedir confirmação", async () => {
    okSuggestions(true);
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    const first = await generate(user);
    await user.click(
      within(screen.getByRole("group", { name: "V — EPI" })).getByRole("button", {
        name: "Remover",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));

    expect(
      screen.queryByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).not.toBeInTheDocument();
    expect(within(first).getAllByText(/informe responsável e prazo/)).toHaveLength(2);

    await user.type(within(first).getByLabelText(/Responsável/), "SESMT");
    await user.type(within(first).getByLabelText(/Prazo/), "2026-12-31");
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() => expect(mockedAccept).toHaveBeenCalledTimes(1));
    expect(mockedAccept.mock.calls[0]?.[1].suggestions[0]).toEqual(
      expect.objectContaining({
        actionResponsible: "SESMT",
        actionDeadline: "2026-12-31",
      }),
    );
  });

  it("voltar e revisar não salva nada", async () => {
    okSuggestions();
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    await generate(user);
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Voltar e revisar" }));

    expect(mockedAccept).not.toHaveBeenCalled();
    expect(
      screen.getByRole("group", {
        name: "III — Controles de Engenharia (Proteção Coletiva)",
      }),
    ).toBeInTheDocument();
  });

  it("com onSaved chama o callback depois de gravar e não atualiza a página", async () => {
    okSuggestions();
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 2 } });
    mockRefresh.mockClear();
    const onSaved = jest.fn();
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} onSaved={onSaved} />);

    await generate(user);
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("sem onSaved atualiza a página depois de gravar", async () => {
    okSuggestions();
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 2 } });
    mockRefresh.mockClear();
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    await generate(user);
    await user.click(screen.getByRole("button", { name: "Salvar medidas" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  });

  it("com autoOpen gera uma única vez ao montar", async () => {
    okSuggestions();
    const { rerender } = render(<SuggestMeasuresSection riskId={RISK_ID} autoOpen />);

    expect(await screen.findAllByRole("group", { name: /^V — EPI/ })).not.toHaveLength(0);
    rerender(<SuggestMeasuresSection riskId={RISK_ID} autoOpen />);

    expect(mockedSuggest).toHaveBeenCalledTimes(1);
  });

  it("explica quando a cota acabou", async () => {
    mockedSuggest.mockResolvedValue({
      ok: false,
      error: { code: "QUOTA_EXCEEDED", message: "erro cru" },
    });
    const user = userEvent.setup();
    render(<SuggestMeasuresSection riskId={RISK_ID} />);

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    expect(await screen.findByText(/limite mensal/)).toBeInTheDocument();
    expect(screen.queryByText("erro cru")).not.toBeInTheDocument();
  });
});
