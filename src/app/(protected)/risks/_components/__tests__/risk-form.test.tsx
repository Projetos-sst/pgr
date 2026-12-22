jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({
  createRiskAction: jest.fn(),
  updateRiskAction: jest.fn(),
}));
// F8 · P11: obra e GES são Combobox com busca no servidor.
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ai-risk-suggestion", () => ({
  fillRisk: jest.fn(),
}));

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { fillRisk } from "@/shared/server/actions/pgr/ai-risk-suggestion";
import { createRiskAction } from "@/shared/server/actions/pgr/risks";
import { AI_REVIEW_DISMISSED_KEY } from "@/shared/domains/platform/ai-review";
import { ESOCIAL_TABLE24_VERSION } from "@/shared/domains/pgr/esocial-table24-data";

import { RiskForm } from "../risk-form";

const hazardSuggestions = (container: HTMLElement) =>
  [...container.querySelectorAll("datalist option")].map((option) =>
    option.getAttribute("value"),
  );

const unitLabels = () =>
  within(screen.getByLabelText(/Unidade de medida/))
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("RiskForm — catálogo de agentes e unidades por grupo", () => {
  it("sugere os agentes e destaca as unidades usuais do grupo escolhido", async () => {
    const user = userEvent.setup();
    const { container } = render(<RiskForm companies={[]} />);
    expect(hazardSuggestions(container)).toEqual([]);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "physical");

    expect(hazardSuggestions(container)).toContain("Ruído contínuo ou intermitente");
    expect(unitLabels()).toEqual(
      expect.arrayContaining(["dB(A)", "ppm (fora do usual do grupo)"]),
    );
  });

  it("mantém selecionada a unidade antiga fora do catálogo ao editar", () => {
    render(
      <RiskForm
        companies={[]}
        riskId="risk"
        initial={{ agentType: "chemical", hazard: "Tinta", measurementUnit: "lux" }}
      />,
    );
    expect(screen.getByLabelText(/Unidade de medida/)).toHaveValue("lux");
    expect(screen.getByLabelText(/Perigo/)).toHaveValue("Tinta");
    expect(unitLabels()).toContain("lux (fora do usual do grupo)");
  });
});

const codeField = () =>
  screen.getByRole("combobox", { name: /Código do agente \(S-2240\)/ });

const codeValue = (container: HTMLElement) =>
  container.querySelector<HTMLInputElement>(
    'input[type="hidden"][name="noxiousAgentCode"]',
  )?.value;

async function openCodeOptions(user: ReturnType<typeof userEvent.setup>) {
  await user.click(codeField());
  const listbox = await screen.findByRole("listbox");
  return (await within(listbox).findAllByRole("option")).map(
    (option) => option.textContent,
  );
}

async function pickCode(user: ReturnType<typeof userEvent.setup>, code: string) {
  await user.click(codeField());
  await user.type(codeField(), code);
  await user.click(await screen.findByRole("option", { name: new RegExp(`^${code}`) }));
}

describe("RiskForm — código do agente pela Tabela 24 do eSocial", () => {
  it("lista só os agentes da Tabela 24 do grupo escolhido e mostra a fonte", async () => {
    const user = userEvent.setup();
    render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "physical");

    const labels = await openCodeOptions(user);
    expect(labels).toContain("02.01.001 — Ruído");
    expect(labels.some((label) => label?.startsWith("01."))).toBe(false);
    expect(screen.getByText(new RegExp(ESOCIAL_TABLE24_VERSION))).toBeInTheDocument();
  });

  it("busca o agente pelo nome, sem acento", async () => {
    const user = userEvent.setup();
    render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "chemical");
    await user.click(codeField());
    await user.type(codeField(), "manganes");

    expect(
      await screen.findByRole("option", {
        name: "01.14.001 — Manganês e seus compostos",
      }),
    ).toBeInTheDocument();
  });

  it("escolher um perigo do catálogo com código preenche o código", async () => {
    const user = userEvent.setup();
    const { container } = render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "physical");
    await user.type(screen.getByLabelText(/Perigo/), "Calor");

    expect(codeValue(container)).toBe("02.01.014");
  });

  it("mostra o aviso de gap sem correspondência e de agente amplo", async () => {
    const user = userEvent.setup();
    const { container } = render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "physical");
    await user.type(screen.getByLabelText(/Perigo/), "Frio");
    expect(
      screen.getByText(
        "Sem correspondência na Tabela 24 do eSocial: o risco fica sem código.",
      ),
    ).toBeInTheDocument();
    expect(codeValue(container)).toBe("");

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "chemical");
    await user.clear(screen.getByLabelText(/Perigo/));
    await user.type(screen.getByLabelText(/Perigo/), "Gases e vapores");
    expect(
      screen.getByText(/Busque no código o agente específico pelo nome/),
    ).toBeInTheDocument();
  });

  it("não sobrescreve a escolha manual ao mudar o perigo", async () => {
    const user = userEvent.setup();
    const { container } = render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "physical");
    await pickCode(user, "02.01.003");
    await user.type(screen.getByLabelText(/Perigo/), "Frio");

    expect(codeValue(container)).toBe("02.01.003");
  });

  it("trocar o grupo limpa o código que não pertence ao novo grupo", async () => {
    const user = userEvent.setup();
    const { container } = render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "physical");
    await pickCode(user, "02.01.003");
    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "chemical");

    expect(codeValue(container)).toBe("");
  });

  it("grupo sem agente na Tabela 24 explica e oferece só os códigos gerais, como 09.01.001", async () => {
    const user = userEvent.setup();
    render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "ergonomic");

    expect(
      screen.getByText(/não tem agente na Tabela 24 do eSocial/),
    ).toBeInTheDocument();
    const options = await openCodeOptions(user);
    expect(options).toContainEqual(expect.stringContaining("09.01.001"));
    expect(options).toHaveLength(4);
  });

  it("duplicar risco com código antigo não oferece o código como salvo", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <RiskForm
        companies={[]}
        initial={{ agentType: "physical", hazard: "Frio", noxiousAgentCode: "LEGADO-1" }}
      />,
    );

    expect(codeValue(container)).toBe("");
    expect(await openCodeOptions(user)).not.toContainEqual(
      expect.stringContaining("LEGADO-1"),
    );
  });

  it("duplicar risco com código válido do grupo mantém o código", () => {
    const { container } = render(
      <RiskForm
        companies={[]}
        initial={{ agentType: "physical", hazard: "Frio", noxiousAgentCode: "02.01.014" }}
      />,
    );

    expect(codeValue(container)).toBe("02.01.014");
  });

  it("preserva o código antigo fora da Tabela 24 ao editar", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <RiskForm
        companies={[]}
        riskId="risk"
        initial={{ agentType: "physical", hazard: "Frio", noxiousAgentCode: "LEGADO-1" }}
      />,
    );

    expect(codeValue(container)).toBe("LEGADO-1");
    await waitFor(() =>
      expect(codeField()).toHaveValue(
        "Código salvo: LEGADO-1 (fora da Tabela 24 para este grupo)",
      ),
    );
    await user.clear(codeField());
    expect(await openCodeOptions(user)).toContainEqual(
      expect.stringContaining(
        "Código salvo: LEGADO-1 (fora da Tabela 24 para este grupo)",
      ),
    );
  });

  it("código vindo do perigo diz de onde veio", async () => {
    const user = userEvent.setup();
    render(<RiskForm companies={[]} />);

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "physical");
    await user.type(screen.getByLabelText(/Perigo/), "Calor");

    expect(screen.getByText("Preenchido pelo perigo.")).toBeInTheDocument();
  });

  it("código antigo avisa e oferece o código do catálogo pronto", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <RiskForm
        companies={[]}
        riskId="risk"
        initial={{ agentType: "physical", hazard: "Calor", noxiousAgentCode: "LEGADO-1" }}
      />,
    );

    expect(
      screen.getByText(/Este código não está na Tabela 24 do eSocial para este grupo/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Usar 02.01.014" }));

    expect(codeValue(container)).toBe("02.01.014");
    expect(screen.queryByText(/não está na Tabela 24 do eSocial/)).toBeNull();
  });

  it("código antigo não aparece como opção em outro grupo", async () => {
    const user = userEvent.setup();
    render(
      <RiskForm
        companies={[]}
        riskId="risk"
        initial={{ agentType: "physical", hazard: "Frio", noxiousAgentCode: "LEGADO-1" }}
      />,
    );

    await user.selectOptions(screen.getByLabelText(/Grupo do agente/), "chemical");
    await user.clear(codeField());

    expect(await openCodeOptions(user)).not.toContainEqual(
      expect.stringContaining("LEGADO-1"),
    );
  });

  it("o preenchimento por IA com perigo do catálogo leva ao código", async () => {
    mockedFill.mockReset();
    localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
    mockedFill.mockResolvedValue({
      ok: true,
      data: {
        risk: {
          agentType: "physical",
          description: "Exposição ao calor",
          hazard: "Calor",
        },
      },
    });
    const user = userEvent.setup();
    const { container } = render(<RiskForm companies={[]} initial={{ gesId: GES_ID }} />);

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    await waitFor(() => expect(codeValue(container)).toBe("02.01.014"));
  });
});

const GES_ID = "11111111-1111-1111-1111-111111111111";

const mockedFill = jest.mocked(fillRisk);
const mockedCreate = jest.mocked(createRiskAction);

function renderWithGes() {
  return render(<RiskForm companies={[]} initial={{ gesId: GES_ID }} />);
}

function aiFilled() {
  mockedFill.mockResolvedValue({
    ok: true,
    data: {
      risk: {
        agentType: "physical",
        description: "Ruído da serra circular",
        hazard: "Ruído contínuo",
        propagation: "Via aérea",
        possibleInjuries: "PAIR",
        exposureTime: "habitual",
      },
    },
  });
}

describe("RiskForm — preencher com a IA pgr-e", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
    mockedFill.mockReset();
    mockedCreate.mockReset();
  });

  it("só oferece o preenchimento depois de escolher o GES", () => {
    render(<RiskForm companies={[]} />);
    expect(
      screen.queryByRole("button", { name: "Preencher com IA pgr-e" }),
    ).not.toBeInTheDocument();
  });

  it("preenche só os campos vazios, usa o que o usuário digitou como foco e marca o que a IA preencheu", async () => {
    aiFilled();
    const user = userEvent.setup();
    renderWithGes();

    await user.type(screen.getByLabelText(/Fontes geradoras/), "Serra circular");
    await user.type(screen.getByLabelText(/^Descrição/), "Ruído");
    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    await waitFor(() =>
      expect(screen.getByLabelText(/Meios de propagação/)).toHaveValue("Via aérea"),
    );
    expect(mockedFill).toHaveBeenCalledWith(GES_ID, {
      agentType: "",
      hazard: "",
      description: "Ruído",
    });
    expect(screen.getByLabelText(/^Descrição/)).toHaveValue("Ruído");
    expect(screen.getByLabelText(/Possíveis lesões/)).toHaveValue("PAIR");
    expect(screen.getByLabelText(/Tempo de exposição/)).toHaveValue("habitual");
    expect(screen.getByLabelText(/Grupo do agente/)).toHaveValue("physical");
    expect(screen.getByLabelText(/Fontes geradoras/)).toHaveValue("Serra circular");
    expect(screen.getAllByText("Preenchido pela IA pgr-e")).toHaveLength(5);
  });

  it("mantém o texto digitado enquanto a IA respondia e não o marca como da IA", async () => {
    let resolveFill: (value: Awaited<ReturnType<typeof fillRisk>>) => void = () => {};
    mockedFill.mockReturnValue(
      new Promise((resolve) => {
        resolveFill = resolve;
      }),
    );
    const user = userEvent.setup();
    renderWithGes();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    await user.type(screen.getByLabelText(/Meios de propagação/), "Contato direto");
    resolveFill({
      ok: true,
      data: {
        risk: {
          agentType: "physical",
          description: "Ruído da serra circular",
          propagation: "Via aérea",
        },
      },
    });

    await waitFor(() =>
      expect(screen.getByLabelText(/^Descrição/)).toHaveValue("Ruído da serra circular"),
    );
    expect(screen.getByLabelText(/Meios de propagação/)).toHaveValue("Contato direto");
    expect(screen.getAllByText("Preenchido pela IA pgr-e")).toHaveLength(2);
  });

  it("tira a marca da IA do campo que o usuário editou", async () => {
    aiFilled();
    const user = userEvent.setup();
    renderWithGes();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    await waitFor(() =>
      expect(screen.getAllByText("Preenchido pela IA pgr-e")).toHaveLength(6),
    );
    await user.type(screen.getByLabelText(/Meios de propagação/), " e contato");

    expect(screen.getAllByText("Preenchido pela IA pgr-e")).toHaveLength(5);
  });

  it("pede confirmação antes de salvar conteúdo preenchido pela IA", async () => {
    aiFilled();
    mockedCreate.mockResolvedValue({
      ok: false,
      error: { code: "X", message: "falhou" },
    });
    const user = userEvent.setup();
    renderWithGes();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Meios de propagação/)).toHaveValue("Via aérea"),
    );
    await user.click(screen.getByRole("button", { name: "Criar risco" }));

    expect(mockedCreate).not.toHaveBeenCalled();
    expect(
      screen.getByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        gesId: GES_ID,
        agentType: "physical",
        description: "Ruído da serra circular",
        propagation: "Via aérea",
        exposureTime: "habitual",
      }),
    );
  });

  it("salva direto quando nada foi preenchido pela IA", async () => {
    mockedCreate.mockResolvedValue({
      ok: false,
      error: { code: "X", message: "falhou" },
    });
    const user = userEvent.setup();
    renderWithGes();

    await user.click(screen.getByRole("button", { name: "Criar risco" }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).not.toBeInTheDocument();
  });

  it("explica a cota mensal estourada", async () => {
    mockedFill.mockResolvedValue({
      ok: false,
      error: { code: "QUOTA_EXCEEDED", message: "cru" },
    });
    const user = userEvent.setup();
    renderWithGes();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(await screen.findByText(/limite mensal/)).toBeInTheDocument();
  });

  it("avisa quando a IA não devolve nenhum risco", async () => {
    mockedFill.mockResolvedValue({ ok: true, data: { risk: null } });
    const user = userEvent.setup();
    renderWithGes();

    await user.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(await screen.findByText(/não conseguiu preencher/)).toBeInTheDocument();
  });
});
