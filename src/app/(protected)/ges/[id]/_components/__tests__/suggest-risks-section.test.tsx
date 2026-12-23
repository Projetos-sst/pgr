const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-suggestion", () => ({
  suggestRisks: jest.fn(),
  acceptSuggestedRisks: jest.fn(),
  fillRisk: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));

import { useEffect } from "react";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  acceptSuggestedRisks,
  fillRisk,
  suggestRisks,
} from "@/shared/server/actions/pgr/ai-risk-suggestion";
import type {
  KnownRisk,
  SelectedRisk,
  SuggestedRisk,
} from "@/shared/domains/pgr/ai-risk-suggestion";
import { AI_REVIEW_DISMISSED_KEY } from "@/shared/domains/platform/ai-review";
import type { SuggestRisksResult } from "@/shared/server/pgr/ai-risk-suggestion-core";
import type { ActionResult } from "@/shared/server/result";

import { GES_DIRTY_HINT, GesEditDirtyProvider, useGesEditDirty } from "../ges-edit-dirty";
import { SuggestRisksSection, type GesContextSummary } from "../suggest-risks-section";

const GES_ID = "11111111-1111-1111-1111-111111111111";
const mockedSuggest = jest.mocked(suggestRisks);
const mockedAccept = jest.mocked(acceptSuggestedRisks);
const mockedFill = jest.mocked(fillRisk);

type User = ReturnType<typeof userEvent.setup>;

function suggestion(
  agentType: SuggestedRisk["agentType"],
  hazard: string,
  extra: Partial<SuggestedRisk> = {},
): SuggestedRisk {
  return { agentType, hazard, description: `${hazard} na rotina`, ...extra };
}

function suggested(
  suggestions: SuggestedRisk[],
  missing: SelectedRisk[] = [],
  hasPsychosocial = true,
): ActionResult<SuggestRisksResult> {
  return { ok: true, data: { suggestions, missing, hasPsychosocial } };
}

function deferred<T>() {
  const box: { resolve: (value: T) => void } = { resolve: () => undefined };
  const promise = new Promise<T>((resolve) => {
    box.resolve = resolve;
  });
  return { promise, resolve: (value: T) => box.resolve(value) };
}

const NOISE = suggestion("physical", "Ruído", {
  sources: "Compressor",
  propagation: "Via aérea",
  possibleInjuries: "PAIR",
  exposureTime: "habitual",
});
const HEAT = suggestion("physical", "Calor");
const POSTURE = suggestion("ergonomic", "Postura inadequada");

const CONTEXT: GesContextSummary = {
  hasProcessDescription: true,
  environmentFilled: 3,
  roleCount: 2,
};

function renderSection(knownRisks: KnownRisk[] = []) {
  return render(
    <SuggestRisksSection gesId={GES_ID} knownRisks={knownRisks} context={CONTEXT} />,
  );
}

async function generate(user: User) {
  await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
}

async function reviewDialog() {
  return within(await screen.findByRole("dialog", { name: /Riscos para revisar/ }));
}

async function openGenerated(user: User, result: ActionResult<SuggestRisksResult>) {
  mockedSuggest.mockResolvedValueOnce(result);
  await generate(user);
  return reviewDialog();
}

async function openBlank(user: User) {
  await user.click(screen.getByRole("button", { name: "Adicionar risco" }));
  return reviewDialog();
}

function Dirtier({ value }: { value: boolean }) {
  const { setDirty } = useGesEditDirty();
  useEffect(() => {
    setDirty(value);
  }, [setDirty, value]);
  return null;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
  mockedSuggest.mockReset();
  mockedAccept.mockReset();
  mockedFill.mockReset();
  mockRouter.refresh.mockReset();
});

describe("SuggestRisksSection — geração e seleção", () => {
  it("mostra o aviso antes de preencher e só chama a IA depois do aceite", async () => {
    localStorage.clear();
    mockedSuggest.mockResolvedValue(suggested([NOISE]));
    const user = userEvent.setup();
    renderSection();

    await generate(user);
    expect(mockedSuggest).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Entendi, preencher" }));
    expect(await screen.findByRole("group", { name: "Risco 1" })).toBeInTheDocument();
    expect(mockedSuggest).toHaveBeenCalledWith(GES_ID, { selected: [], drafts: [] });
  });

  it("envia só os riscos marcados e mostra um cartão para cada", async () => {
    mockedSuggest.mockResolvedValue(suggested([NOISE, HEAT, POSTURE]));
    const user = userEvent.setup();
    renderSection();

    await user.click(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    );
    await user.click(screen.getByRole("checkbox", { name: "Calor" }));
    await user.click(screen.getByRole("checkbox", { name: "Postura inadequada" }));
    await generate(user);

    for (const title of ["Risco 1", "Risco 2", "Risco 3"]) {
      expect(await screen.findByRole("group", { name: title })).toBeInTheDocument();
    }
    expect(mockedSuggest).toHaveBeenCalledWith(GES_ID, {
      selected: [
        { agentType: "physical", hazard: "Ruído contínuo ou intermitente" },
        { agentType: "physical", hazard: "Calor" },
        { agentType: "ergonomic", hazard: "Postura inadequada" },
      ],
      drafts: [],
    });
  });

  it("abre cada risco como cartão editável marcado como da IA, na ordem pedida", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE, HEAT]));

    const first = within(dialog.getByRole("group", { name: "Risco 1" }));
    expect(first.getByLabelText(/Descrição/)).toHaveValue("Ruído na rotina");
    expect(first.getByLabelText(/Meios de propagação/)).toHaveValue("Via aérea");
    expect(first.getByLabelText(/Possíveis lesões/)).toHaveValue("PAIR");
    expect(first.getByLabelText(/Tempo de exposição/)).toHaveValue("habitual");
    expect(first.getByLabelText(/Grupo do agente/)).toHaveValue("physical");
    expect(dialog.getAllByText("Preenchido pela IA pgr-e")).toHaveLength(2);

    const order = Array.from(
      dialog
        .getByRole("group", { name: "Risco 1" })
        .querySelectorAll("input, select, textarea"),
    ).map((field) => field.getAttribute("name")?.replace(/^risk-\d+-/, ""));
    expect(order).toEqual([
      "agentType",
      "hazard",
      "description",
      "exposureTime",
      "sources",
      "propagation",
      "possibleInjuries",
    ]);
  });

  it("explica quando a IA está indisponível e fecha a revisão", async () => {
    mockedSuggest.mockResolvedValue({
      ok: false,
      error: { code: "AI_UNAVAILABLE", message: "erro cru" },
    });
    const user = userEvent.setup();
    renderSection();

    await generate(user);
    expect(await screen.findByText(/indisponível/)).toBeInTheDocument();
    expect(screen.queryByText("erro cru")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("mostra a espera com etapas próprias e o texto de apoio", async () => {
    const pending = deferred<ActionResult<SuggestRisksResult>>();
    mockedSuggest.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    renderSection();

    await generate(user);
    expect(await screen.findByText("Enviando os dados do GES…")).toBeInTheDocument();
    expect(screen.getByText("Leva até 20 s")).toBeInTheDocument();
    expect(screen.queryByText("Pensando…")).not.toBeInTheDocument();
    await act(async () => pending.resolve(suggested([])));
  });
});

describe("SuggestRisksSection — pendentes e psicossocial", () => {
  it("lista o que a IA não devolveu e permite tentar de novo só com eles", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE], [HEAT_SELECTED]));

    expect(
      dialog.getByText("A IA não devolveu 1 dos riscos marcados"),
    ).toBeInTheDocument();
    expect(dialog.getByText(/Calor/)).toBeInTheDocument();

    mockedSuggest.mockResolvedValueOnce(suggested([HEAT]));
    await user.click(dialog.getByRole("button", { name: "Tentar de novo" }));

    expect(await dialog.findByRole("group", { name: "Risco 2" })).toBeInTheDocument();
    expect(mockedSuggest).toHaveBeenLastCalledWith(GES_ID, {
      selected: [HEAT_SELECTED],
      drafts: [
        { agentType: "physical", hazard: "Ruído", description: "Ruído na rotina" },
      ],
    });
    expect(dialog.queryByText(/A IA não devolveu/)).not.toBeInTheDocument();
  });

  it("preenche à mão: abre cartão com grupo e perigo e tira da lista", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE], [HEAT_SELECTED]));

    await user.click(dialog.getByRole("button", { name: "Preencher à mão" }));

    const card = within(dialog.getByRole("group", { name: "Risco 2" }));
    expect(card.getByLabelText(/Grupo do agente/)).toHaveValue("physical");
    expect(card.getByLabelText(/Perigo/)).toHaveValue("Calor");
    expect(card.getByLabelText(/Descrição/)).toHaveValue("");
    expect(dialog.queryByText(/A IA não devolveu/)).not.toBeInTheDocument();
  });

  it("mostra o aviso psicossocial e o some ao incluir um cartão do grupo", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE], [], false));

    expect(
      dialog.getByText(/Nenhum fator psicossocial foi sugerido/),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Incluir fator psicossocial" }));

    const card = within(dialog.getByRole("group", { name: "Risco 2" }));
    expect(card.getByLabelText(/Grupo do agente/)).toHaveValue("psychosocial");
    expect(dialog.queryByText(/Nenhum fator psicossocial/)).not.toBeInTheDocument();
  });

  it("não mostra o aviso quando já há fator psicossocial", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE], [], true));

    expect(dialog.queryByText(/Nenhum fator psicossocial/)).not.toBeInTheDocument();
  });

  it("não volta a mostrar o aviso depois que um fator já foi visto", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE], [], true));

    mockedSuggest.mockResolvedValueOnce(suggested([HEAT], [], false));
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));

    expect(await dialog.findByRole("group", { name: "Risco 2" })).toBeInTheDocument();
    expect(dialog.queryByText(/Nenhum fator psicossocial/)).not.toBeInTheDocument();
  });
});

const HEAT_SELECTED: SelectedRisk = { agentType: "physical", hazard: "Calor" };

describe("SuggestRisksSection — Sugerir mais e limite", () => {
  it("preserva a edição feita durante a espera e acrescenta só os novos", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    const pending = deferred<ActionResult<SuggestRisksResult>>();
    mockedSuggest.mockReturnValueOnce(pending.promise);
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));

    const description = within(
      dialog.getByRole("group", { name: "Risco 1" }),
    ).getByLabelText(/Descrição/);
    await user.clear(description);
    await user.type(description, "Editado na espera");
    await act(async () => pending.resolve(suggested([POSTURE])));

    expect(await dialog.findByRole("group", { name: "Risco 2" })).toBeInTheDocument();
    expect(
      within(dialog.getByRole("group", { name: "Risco 1" })).getByLabelText(/Descrição/),
    ).toHaveValue("Editado na espera");
    expect(mockedSuggest).toHaveBeenLastCalledWith(GES_ID, {
      selected: [],
      drafts: [
        { agentType: "physical", hazard: "Ruído", description: "Ruído na rotina" },
      ],
    });
  });

  it("avisa quando a IA não encontra outro risco", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    mockedSuggest.mockResolvedValueOnce(suggested([]));
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));

    expect(
      await dialog.findByText(
        "A IA não encontrou outro risco além dos que já estão neste GES.",
      ),
    ).toBeInTheDocument();
    expect(dialog.getAllByRole("group")).toHaveLength(1);
  });

  it("mantém os cartões quando Sugerir mais falha", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    mockedSuggest.mockResolvedValueOnce({
      ok: false,
      error: { code: "AI_UNAVAILABLE", message: "erro cru" },
    });
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));

    expect(await dialog.findByText(/indisponível/)).toBeInTheDocument();
    expect(dialog.getByRole("group", { name: "Risco 1" })).toBeInTheDocument();
  });

  it("bloqueia Adicionar risco e Sugerir mais em 12 cartões, com o aviso", async () => {
    const twelve = Array.from({ length: 12 }, (_, index) =>
      suggestion("physical", `Perigo ${index + 1}`),
    );
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested(twelve));

    expect(dialog.getByRole("button", { name: "Adicionar risco" })).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Sugerir mais" })).toBeDisabled();
    expect(
      dialog.getByText(
        "Limite de 12 riscos por envio. Salve estes e adicione os outros em seguida.",
      ),
    ).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Salvar 12 riscos no GES" })).toBeEnabled();
  });
});

describe("SuggestRisksSection — cartão manual", () => {
  it("só habilita Preencher com IA com grupo e perigo e aplica só campos vazios", async () => {
    mockedFill.mockResolvedValue({
      ok: true,
      data: {
        risk: suggestion("physical", "Ruído", {
          description: "Texto da IA",
          sources: "Compressor",
        }),
      },
    });
    const user = userEvent.setup();
    renderSection();
    const dialog = await openBlank(user);
    const card = within(dialog.getByRole("group", { name: "Risco 1" }));

    expect(card.getByRole("button", { name: "Preencher com IA pgr-e" })).toBeDisabled();
    expect(
      card.getByText("Escolha o grupo e informe o perigo para a IA preencher o resto."),
    ).toBeInTheDocument();
    await user.selectOptions(card.getByLabelText(/Grupo do agente/), "physical");
    await user.type(card.getByLabelText(/Perigo/), "Ruído");
    expect(
      card.queryByText("Escolha o grupo e informe o perigo para a IA preencher o resto."),
    ).not.toBeInTheDocument();
    await user.type(card.getByLabelText(/Descrição/), "Minha descrição");
    await user.click(card.getByRole("button", { name: "Preencher com IA pgr-e" }));

    await waitFor(() =>
      expect(card.getByLabelText(/Fontes geradoras/)).toHaveValue("Compressor"),
    );
    expect(mockedFill).toHaveBeenCalledWith(GES_ID, {
      agentType: "physical",
      hazard: "Ruído",
      description: "Minha descrição",
    });
    expect(card.getByLabelText(/Descrição/)).toHaveValue("Minha descrição");
    expect(card.getByText("A IA preencheu: Fontes geradoras")).toBeInTheDocument();
  });

  it("avisa no cartão quando a IA não devolve nada, sem perder o que foi digitado", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { risk: null } });
    const user = userEvent.setup();
    renderSection();
    const dialog = await openBlank(user);
    const card = within(dialog.getByRole("group", { name: "Risco 1" }));

    await user.selectOptions(card.getByLabelText(/Grupo do agente/), "physical");
    await user.type(card.getByLabelText(/Perigo/), "Ruído");
    await user.click(card.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(await card.findByText(/A IA não encontrou sugestão/)).toBeInTheDocument();
    expect(card.getByLabelText(/Perigo/)).toHaveValue("Ruído");
  });

  it("avisa quando o perigo já existe neste GES", async () => {
    const user = userEvent.setup();
    renderSection([{ agentType: "physical", hazard: "Ruído" }]);
    const dialog = await openBlank(user);
    const card = within(dialog.getByRole("group", { name: "Risco 1" }));

    await user.selectOptions(card.getByLabelText(/Grupo do agente/), "physical");
    await user.type(card.getByLabelText(/Perigo/), "ruído");

    expect(card.getByText("Já existe neste GES: ruído")).toBeInTheDocument();
  });
});

describe("SuggestRisksSection — continuar análise", () => {
  it("mostra a fila pendente com o link para o assistente", () => {
    render(
      <SuggestRisksSection
        gesId={GES_ID}
        knownRisks={[]}
        context={CONTEXT}
        pendingAnalysis={3}
      />,
    );

    expect(screen.getByText("Faltam 3 riscos para analisar.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Continuar análise" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/analyze`,
    );
  });

  it("vindo do PGR, Continuar análise leva a volta ao assistente", () => {
    const back = "/pgr/44444444-4444-4444-8444-444444444444?tab=ges";
    render(
      <SuggestRisksSection
        gesId={GES_ID}
        knownRisks={[]}
        context={CONTEXT}
        pendingAnalysis={2}
        returnTo={back}
      />,
    );

    expect(screen.getByRole("link", { name: "Continuar análise" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/analyze?returnTo=${encodeURIComponent(back)}`,
    );
  });

  it("usa o singular com um único risco", () => {
    render(
      <SuggestRisksSection
        gesId={GES_ID}
        knownRisks={[]}
        context={CONTEXT}
        pendingAnalysis={1}
      />,
    );

    expect(screen.getByText("Falta 1 risco para analisar.")).toBeInTheDocument();
  });

  it("não mostra a linha sem fila pendente", () => {
    renderSection();

    expect(screen.queryByText(/para analisar/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Continuar análise" }),
    ).not.toBeInTheDocument();
  });

  it("com o aviso de riscos salvos na tela só mostra o Analisar agora", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    render(
      <SuggestRisksSection
        gesId={GES_ID}
        knownRisks={[]}
        context={CONTEXT}
        pendingAnalysis={2}
      />,
    );
    const dialog = await openBlank(user);
    const card = within(dialog.getByRole("group", { name: "Risco 1" }));

    await user.selectOptions(card.getByLabelText(/Grupo do agente/), "chemical");
    await user.type(card.getByLabelText(/Descrição/), "Poeira");
    await user.click(dialog.getByRole("button", { name: "Salvar 1 risco no GES" }));

    expect(
      await screen.findByRole("link", { name: "Analisar agora" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/para analisar/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Continuar análise" }),
    ).not.toBeInTheDocument();
  });
});

describe("SuggestRisksSection — salvar", () => {
  it("salva o cartão manual e o da IA juntos, só depois da confirmação", async () => {
    mockedAccept.mockResolvedValue({
      ok: true,
      data: { created: 2 },
    });
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    await user.click(dialog.getByRole("button", { name: "Adicionar risco" }));
    const card = within(dialog.getByRole("group", { name: "Risco 2" }));
    await user.selectOptions(card.getByLabelText(/Grupo do agente/), "chemical");
    await user.type(card.getByLabelText(/Descrição/), "Poeira de madeira");

    await user.click(dialog.getByRole("button", { name: "Salvar 2 riscos no GES" }));
    expect(mockedAccept).not.toHaveBeenCalled();
    expect(
      screen.getByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    await waitFor(() => expect(mockedAccept).toHaveBeenCalledTimes(1));
    expect(mockedAccept).toHaveBeenCalledWith(GES_ID, {
      suggestions: [
        expect.objectContaining({ agentType: "physical", hazard: "Ruído" }),
        expect.objectContaining({
          agentType: "chemical",
          description: "Poeira de madeira",
        }),
      ],
    });
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
  });

  it("salva direto, sem confirmação, quando todos os cartões são manuais", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    renderSection();
    const dialog = await openBlank(user);
    const card = within(dialog.getByRole("group", { name: "Risco 1" }));

    await user.selectOptions(card.getByLabelText(/Grupo do agente/), "chemical");
    await user.type(card.getByLabelText(/Descrição/), "Poeira");
    await user.click(dialog.getByRole("button", { name: "Salvar 1 risco no GES" }));

    await waitFor(() => expect(mockedAccept).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).not.toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent("1 risco salvo");
  });

  it("mostra o erro no campo e não envia cartão sem grupo ou descrição", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openBlank(user);

    await user.click(dialog.getByRole("button", { name: "Salvar 1 risco no GES" }));

    expect(dialog.getByText("Escolha o grupo do agente.")).toBeInTheDocument();
    expect(dialog.getByText("Informe a descrição.")).toBeInTheDocument();
    expect(mockedAccept).not.toHaveBeenCalled();
  });

  it("mantém tudo na revisão e não atualiza a página quando salvar falha", async () => {
    mockedAccept.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: "Dados inválidos." },
    });
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    await user.click(dialog.getByRole("button", { name: "Salvar 1 risco no GES" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    expect(await dialog.findByText("Dados inválidos.")).toBeInTheDocument();
    expect(dialog.getByRole("group", { name: "Risco 1" })).toBeInTheDocument();
    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it("depois de salvar avisa com os nomes, mantém pendentes marcados e permite outro risco", async () => {
    mockedAccept.mockResolvedValue({ ok: true, data: { created: 1 } });
    const user = userEvent.setup();
    renderSection();
    await user.click(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    );
    await user.click(screen.getByRole("checkbox", { name: "Calor" }));
    const dialog = await openGenerated(user, suggested([NOISE], [HEAT_SELECTED]));

    await user.click(dialog.getByRole("button", { name: "Salvar 1 risco no GES" }));
    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));

    const notice = await screen.findByText(/1 risco salvo sem avaliação: Ruído\./);
    expect(notice).toHaveTextContent(/Calor/);
    expect(
      within(notice).getByRole("link", { name: "Riscos deste GES" }),
    ).toHaveAttribute("href", "#riscos");
    expect(screen.getByRole("link", { name: "Analisar agora" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/analyze`,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Calor" })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    ).not.toBeChecked();
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);

    const again = await openBlank(user);
    expect(again.getByRole("group", { name: "Risco 1" })).toBeInTheDocument();
  });
});

describe("SuggestRisksSection — fechar, continuar e descartar", () => {
  it("fecha mantendo o rascunho, que volta por Continuar revisão", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE, HEAT]));

    await user.click(dialog.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Preencher com IA pgr-e" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Continuar revisão (2)" }));
    const reopened = await reviewDialog();
    expect(reopened.getAllByRole("group")).toHaveLength(2);
  });

  it("pede confirmação antes de descartar o rascunho", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE, HEAT]));
    await user.click(dialog.getByRole("button", { name: "Fechar" }));

    await user.click(screen.getByRole("button", { name: "Descartar" }));
    expect(screen.getByText("Descartar 2 riscos?")).toBeInTheDocument();
    expect(screen.getByText("As edições se perdem.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(
      screen.getByRole("button", { name: "Continuar revisão (2)" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Descartar" }));
    const confirm = within(screen.getByRole("dialog"));
    await user.click(confirm.getByRole("button", { name: "Descartar" }));

    expect(
      screen.queryByRole("button", { name: "Continuar revisão (2)" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preencher com IA pgr-e" })).toBeEnabled();
  });

  it("Parar descarta a resposta da primeira geração", async () => {
    const pending = deferred<ActionResult<SuggestRisksResult>>();
    mockedSuggest.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    renderSection();

    await generate(user);
    await user.click(await screen.findByRole("button", { name: "Parar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByText("A sugestão foi descartada. Ela pode contar na cota do mês."),
    ).toBeInTheDocument();

    await act(async () => pending.resolve(suggested([NOISE])));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Continuar revisão/ }),
    ).not.toBeInTheDocument();
  });

  it("Esc na primeira geração age como Parar", async () => {
    const pending = deferred<ActionResult<SuggestRisksResult>>();
    mockedSuggest.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    renderSection();

    await generate(user);
    await screen.findByRole("button", { name: "Parar" });
    await user.keyboard("{Escape}");
    expect(
      screen.getByText("A sugestão foi descartada. Ela pode contar na cota do mês."),
    ).toBeInTheDocument();

    await act(async () => pending.resolve(suggested([NOISE])));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Esc fecha a revisão, mas não com uma confirmação por cima", async () => {
    const user = userEvent.setup();
    renderSection();
    await openGenerated(user, suggested([NOISE]));

    expect(screen.getByRole("heading", { name: /Riscos para revisar/ })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Salvar 1 risco no GES" }));
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("dialog", { name: /Riscos para revisar/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Confirmar conteúdo preenchido pela IA pgr-e")).toBeNull();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Continuar revisão (1)" }),
    ).toBeInTheDocument();
  });
});

describe("SuggestRisksSection — GES com alteração não salva", () => {
  it("desabilita Preencher com IA e Sugerir mais e mostra o motivo", async () => {
    const user = userEvent.setup();
    const view = render(
      <GesEditDirtyProvider>
        <Dirtier value={false} />
        <SuggestRisksSection gesId={GES_ID} knownRisks={[]} context={CONTEXT} />
      </GesEditDirtyProvider>,
    );
    const dialog = await openBlank(user);
    expect(dialog.getByRole("button", { name: "Sugerir mais" })).toBeEnabled();
    await user.click(dialog.getByRole("button", { name: "Fechar" }));
    await user.click(screen.getByRole("button", { name: "Continuar revisão (1)" }));

    view.rerender(
      <GesEditDirtyProvider>
        <Dirtier value />
        <SuggestRisksSection gesId={GES_ID} knownRisks={[]} context={CONTEXT} />
      </GesEditDirtyProvider>,
    );

    const reopened = await reviewDialog();
    expect(reopened.getByRole("button", { name: "Sugerir mais" })).toBeDisabled();
    expect(reopened.getByText(GES_DIRTY_HINT)).toBeInTheDocument();
  });

  it("desabilita o botão de preencher na seção com a frase de apoio", async () => {
    render(
      <GesEditDirtyProvider>
        <Dirtier value />
        <SuggestRisksSection gesId={GES_ID} knownRisks={[]} context={CONTEXT} />
      </GesEditDirtyProvider>,
    );

    expect(await screen.findByText(GES_DIRTY_HINT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preencher com IA pgr-e" })).toBeDisabled();
  });

  it("o link do modal aponta para o formulário e fecha a revisão sem perder os cartões", async () => {
    const user = userEvent.setup();
    const view = render(
      <GesEditDirtyProvider>
        <Dirtier value={false} />
        <SuggestRisksSection gesId={GES_ID} knownRisks={[]} context={CONTEXT} />
      </GesEditDirtyProvider>,
    );
    await openBlank(user);
    view.rerender(
      <GesEditDirtyProvider>
        <Dirtier value />
        <SuggestRisksSection gesId={GES_ID} knownRisks={[]} context={CONTEXT} />
      </GesEditDirtyProvider>,
    );

    const dialog = await reviewDialog();
    const link = dialog.getByRole("link", { name: "Salvar alterações do GES" });
    expect(link).toHaveAttribute("href", "#ges-form");
    await user.click(link);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Continuar revisão (1)" }),
    ).toBeInTheDocument();
  });

  it("o aviso de GES alterado tem o link para salvar no formulário", async () => {
    render(
      <GesEditDirtyProvider>
        <Dirtier value />
        <SuggestRisksSection gesId={GES_ID} knownRisks={[]} context={CONTEXT} />
      </GesEditDirtyProvider>,
    );

    expect(
      await screen.findByRole("link", { name: "Salvar alterações do GES" }),
    ).toHaveAttribute("href", "#ges-form");
  });
});

describe("SuggestRisksSection — resumo e revisão", () => {
  it("mostra ao lado do botão o que a IA vai receber", async () => {
    const user = userEvent.setup();
    renderSection();

    expect(
      screen.getByText("Nenhum marcado: a IA escolhe pelo contexto do GES"),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    );
    expect(screen.getByText("1 marcado: a IA detalha só esse")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Calor" }));
    expect(screen.getByText("2 marcados: a IA detalha só esses")).toBeInTheDocument();
  });

  it("mantém só Salvar no rodapé e leva as ações para o fim da lista", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    const footer = dialog.getByRole("button", { name: /^Salvar/ }).closest("footer");
    expect(footer).not.toBeNull();
    if (!footer) return;
    expect(within(footer).getAllByRole("button")).toHaveLength(1);
    const add = dialog.getByRole("button", { name: "Adicionar risco" });
    const more = dialog.getByRole("button", { name: "Sugerir mais" });
    expect(footer).not.toContainElement(add);
    expect(footer).not.toContainElement(more);
    const last = dialog.getByRole("group", { name: "Risco 1" });
    expect(last.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("põe os avisos psicossocial e de pendentes antes do primeiro cartão", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE], [HEAT_SELECTED], false));

    const first = dialog.getByRole("group", { name: "Risco 1" });
    for (const note of [
      dialog.getByText(/Nenhum fator psicossocial foi sugerido/),
      dialog.getByText("A IA não devolveu 1 dos riscos marcados"),
    ]) {
      expect(note.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    }
  });

  it("mostra a base usada: os marcados ou o GES salvo", async () => {
    const user = userEvent.setup();
    const first = renderSection();
    const marked = await (async () => {
      await user.click(
        screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
      );
      await user.click(screen.getByRole("checkbox", { name: "Calor" }));
      return openGenerated(user, suggested([NOISE, HEAT]));
    })();
    expect(marked.getByText("A IA detalhou os 2 riscos marcados.")).toBeInTheDocument();
    first.unmount();

    renderSection();
    const unmarked = await openGenerated(user, suggested([NOISE]));
    expect(
      unmarked.getByText(
        "A IA usou o GES salvo: descrição do processo, 3 de 7 campos do ambiente e 2 funções.",
      ),
    ).toBeInTheDocument();
  });

  it("explica a geração vazia sem riscos marcados e mantém a frase antiga ao remover", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([], [], true));

    expect(
      dialog.getByText(
        "A IA não achou riscos com o que o GES tem salvo. Descreva o processo e vincule as funções, salve o GES e gere de novo.",
      ),
    ).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: "Adicionar risco" }));
    await user.click(dialog.getByRole("button", { name: "Remover" }));
    expect(dialog.getByText(/Nenhum risco na revisão/)).toBeInTheDocument();
    expect(dialog.queryByText(/A IA não achou riscos/)).not.toBeInTheDocument();
  });

  it("foca o grupo do agente do cartão novo", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    await user.click(dialog.getByRole("button", { name: "Adicionar risco" }));
    const card = within(dialog.getByRole("group", { name: "Risco 2" }));
    expect(card.getByLabelText(/Grupo do agente/)).toHaveFocus();
  });
});

describe("SuggestRisksSection — Sugerir mais e Tentar de novo", () => {
  it("conta os cartões novos, lista os perigos e foca o primeiro", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    mockedSuggest.mockResolvedValueOnce(suggested([NOISE, HEAT, POSTURE]));
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));

    expect(
      await dialog.findByText(
        "2 riscos novos no fim da lista: Calor, Postura inadequada",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog.getByRole("group", { name: "Risco 2" })).getByLabelText(
        /Grupo do agente/,
      ),
    ).toHaveFocus();
  });

  it("usa o singular com um cartão novo", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    mockedSuggest.mockResolvedValueOnce(suggested([HEAT]));
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));

    expect(
      await dialog.findByText("1 risco novo no fim da lista: Calor"),
    ).toBeInTheDocument();
  });

  it("avisa que não achou outro quando todos os riscos eram repetidos", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    mockedSuggest.mockResolvedValueOnce(suggested([NOISE]));
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));

    expect(
      await dialog.findByText(
        "A IA não encontrou outro risco além dos que já estão neste GES.",
      ),
    ).toBeInTheDocument();
    expect(dialog.getAllByRole("group")).toHaveLength(1);
  });

  it("mostra o progresso e Parar descarta a resposta sem apagar os cartões", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    const pending = deferred<ActionResult<SuggestRisksResult>>();
    mockedSuggest.mockReturnValueOnce(pending.promise);
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));
    expect(await dialog.findByText("Enviando os riscos da revisão…")).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: "Parar" }));
    expect(dialog.queryByText("Enviando os riscos da revisão…")).not.toBeInTheDocument();
    expect(dialog.getByRole("group", { name: "Risco 1" })).toBeInTheDocument();

    await act(async () => pending.resolve(suggested([POSTURE])));
    expect(dialog.getAllByRole("group")).toHaveLength(1);
    expect(dialog.queryByText(/risco novo/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: /Riscos para revisar/ }),
    ).toBeInTheDocument();
  });

  it("Esc durante o Sugerir mais para a busca e mantém a revisão aberta", async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    const pending = deferred<ActionResult<SuggestRisksResult>>();
    mockedSuggest.mockReturnValueOnce(pending.promise);
    await user.click(dialog.getByRole("button", { name: "Sugerir mais" }));
    await dialog.findByRole("button", { name: "Parar" });
    await user.keyboard("{Escape}");

    expect(dialog.queryByRole("button", { name: "Parar" })).not.toBeInTheDocument();
    await act(async () => pending.resolve(suggested([POSTURE])));
    expect(dialog.getAllByRole("group")).toHaveLength(1);
  });

  it("explica por que Tentar de novo está desabilitado acima do teto", async () => {
    const eleven = Array.from({ length: 11 }, (_, index) =>
      suggestion("physical", `Perigo ${index + 1}`),
    );
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(
      user,
      suggested(eleven, [HEAT_SELECTED, { agentType: "ergonomic", hazard: "Postura" }]),
    );

    expect(dialog.getByRole("button", { name: "Tentar de novo" })).toBeDisabled();
    expect(
      dialog.getByText(
        "Remova 1 cartão ou salve estes para tentar de novo. O limite é 12 por envio.",
      ),
    ).toBeInTheDocument();
  });

  it("usa o plural quando faltam vários cartões para caber", async () => {
    const eleven = Array.from({ length: 11 }, (_, index) =>
      suggestion("physical", `Perigo ${index + 1}`),
    );
    const user = userEvent.setup();
    renderSection();
    const dialog = await openGenerated(
      user,
      suggested(eleven, [
        HEAT_SELECTED,
        { agentType: "ergonomic", hazard: "Postura" },
        { agentType: "chemical", hazard: "Poeira" },
      ]),
    );

    expect(
      dialog.getByText(
        "Remova 2 cartões ou salve estes para tentar de novo. O limite é 12 por envio.",
      ),
    ).toBeInTheDocument();
  });
});

describe("SuggestRisksSection — campos nativos", () => {
  it("não tem campo nativo fora dos componentes de formulário", async () => {
    const user = userEvent.setup();
    const { container } = renderSection();
    const dialog = await openGenerated(user, suggested([NOISE]));

    const fields = [
      ...Array.from(container.querySelectorAll("input, select, textarea")),
      ...Array.from(
        screen
          .getByRole("dialog", { name: /Riscos para revisar/ })
          .querySelectorAll("input, select, textarea"),
      ),
    ];
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) {
      expect(field.closest("label") ?? field.closest("fieldset")).not.toBeNull();
    }
    for (const button of dialog.getAllByRole("button")) {
      expect(button).toHaveAttribute("type", "button");
    }
  });
});
