import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { KnownRisk, SelectedRisk } from "@/shared/domains/pgr/ai-risk-suggestion";
import { OBSERVED_RISKS } from "@/shared/domains/pgr/risk-agent-catalog";

import { RiskPicker } from "../risk-picker";

function Harness({
  knownRisks = [],
  initial = [],
  disabled,
  onSpy,
}: {
  knownRisks?: KnownRisk[];
  initial?: SelectedRisk[];
  disabled?: boolean;
  onSpy?: (next: SelectedRisk[]) => void;
}) {
  const [selected, setSelected] = useState<SelectedRisk[]>(initial);
  return (
    <RiskPicker
      knownRisks={knownRisks}
      selected={selected}
      disabled={disabled}
      onChange={(next) => {
        onSpy?.(next);
        setSelected(next);
      }}
    />
  );
}

const ALL_CATALOG: SelectedRisk[] = OBSERVED_RISKS.flatMap((group) =>
  group.hazards.map((hazard) => ({ agentType: group.agentType, hazard })),
);

const TWELVE = ALL_CATALOG.slice(0, 12);

async function includeRisk(
  user: ReturnType<typeof userEvent.setup>,
  group: string,
  name: string,
) {
  await user.selectOptions(screen.getByLabelText(/^Grupo do agente/), group);
  await user.type(screen.getByLabelText(/^Nome do risco/), name);
  await user.click(screen.getByRole("button", { name: "Incluir na lista" }));
}

describe("RiskPicker — grupos e títulos", () => {
  it("mostra o título, a ajuda e os 6 grupos observados em details", () => {
    const { container } = render(<Harness />);

    expect(
      screen.getByRole("heading", { name: "Riscos observados no local" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Marque o que você viu e a IA detalha só esses. Sem marcar nada, ela escolhe os riscos pelo contexto do GES.",
      ),
    ).toBeInTheDocument();

    const groups = container.querySelectorAll("details");
    expect(groups).toHaveLength(8);
    const names = [...groups].map((group) => group.querySelector("summary")?.textContent);
    expect(names).toEqual([
      expect.stringContaining("Físico"),
      expect.stringContaining("Químico"),
      expect.stringContaining("Biológico"),
      expect.stringContaining("Ergonômico"),
      expect.stringContaining("Mecânico"),
      expect.stringContaining("Acidentes"),
      expect.stringContaining("Fatores psicossociais"),
      "Incluir risco fora da lista",
    ]);
    expect(groups[7]).not.toHaveAttribute("open");
  });

  it("os checkboxes dos grupos usam 2 colunas no celular e 3 em xl", () => {
    const { container } = render(<Harness />);

    const layout = container.querySelector("details > div");
    expect(layout).toHaveClass("[&_fieldset>div]:grid-cols-2");
    expect(layout).toHaveClass("xl:[&_fieldset>div]:grid-cols-3");
  });

  it("o contador de marcados vive numa região viva", () => {
    render(<Harness />);

    expect(screen.getByText("0 de 12 marcados")).toHaveAttribute("aria-live", "polite");
  });
});

describe("RiskPicker — marcação", () => {
  it("marcar Ruído, Calor e Postura inadequada entrega os três na ordem de marcação", async () => {
    const user = userEvent.setup();
    const onSpy = jest.fn();
    render(<Harness onSpy={onSpy} />);

    await user.click(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    );
    await user.click(screen.getByRole("checkbox", { name: "Calor" }));
    await user.click(screen.getByRole("checkbox", { name: "Postura inadequada" }));

    expect(onSpy).toHaveBeenNthCalledWith(1, [
      { agentType: "physical", hazard: "Ruído contínuo ou intermitente" },
    ]);
    expect(onSpy).toHaveBeenNthCalledWith(2, [
      { agentType: "physical", hazard: "Ruído contínuo ou intermitente" },
      { agentType: "physical", hazard: "Calor" },
    ]);
    expect(onSpy).toHaveBeenLastCalledWith([
      { agentType: "physical", hazard: "Ruído contínuo ou intermitente" },
      { agentType: "physical", hazard: "Calor" },
      { agentType: "ergonomic", hazard: "Postura inadequada" },
    ]);
    expect(screen.getByText("3 de 12 marcados")).toBeInTheDocument();
  });

  it("desmarcar tira o risco da lista e mantém a ordem dos demais", async () => {
    const user = userEvent.setup();
    const onSpy = jest.fn();
    render(
      <Harness
        onSpy={onSpy}
        initial={[
          { agentType: "physical", hazard: "Ruído contínuo ou intermitente" },
          { agentType: "physical", hazard: "Calor" },
        ]}
      />,
    );

    await user.click(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    );

    expect(onSpy).toHaveBeenLastCalledWith([{ agentType: "physical", hazard: "Calor" }]);
  });

  it("opção já cadastrada no GES fica desabilitada com (já cadastrado)", () => {
    render(<Harness knownRisks={[{ agentType: "physical", hazard: "Calor" }]} />);

    const known = screen.getByRole("checkbox", { name: "Calor (já cadastrado)" });
    expect(known).toBeDisabled();
    expect(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    ).toBeEnabled();
  });

  it("com 12 marcados, as demais ficam desabilitadas e aparece o aviso", () => {
    render(<Harness initial={TWELVE} />);

    expect(screen.getByText("12 de 12 marcados")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Limite de 12 riscos por geração. Gere e salve estes, depois marque os outros.",
    );
    expect(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("checkbox", {
        name: "Levantamento e transporte manual de cargas",
      }),
    ).toBeDisabled();
  });

  it("nunca entrega 13 riscos ao marcar com o limite já atingido", async () => {
    const user = userEvent.setup();
    const onSpy = jest.fn();
    render(<Harness initial={TWELVE} onSpy={onSpy} />);

    await user.click(
      screen.getByRole("checkbox", {
        name: "Levantamento e transporte manual de cargas",
      }),
    );

    expect(onSpy).not.toHaveBeenCalled();
  });

  it("sem marcados não mostra o aviso de limite nem o botão de limpar", () => {
    render(<Harness />);

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: "Limpar seleção" })).toBeNull();
  });

  it("limpar seleção zera os marcados e aparece só com marcados", async () => {
    const user = userEvent.setup();
    const onSpy = jest.fn();
    render(
      <Harness
        onSpy={onSpy}
        initial={[{ agentType: "physical", hazard: "Ruído contínuo ou intermitente" }]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Limpar seleção" }));

    expect(onSpy).toHaveBeenLastCalledWith([]);
    expect(screen.getByText("0 de 12 marcados")).toBeInTheDocument();
  });

  it("desabilitado trava checkboxes, campos e botões", () => {
    render(
      <Harness
        disabled
        initial={[{ agentType: "physical", hazard: "Ruído contínuo ou intermitente" }]}
      />,
    );

    expect(
      screen.getByRole("checkbox", { name: "Ruído contínuo ou intermitente" }),
    ).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Calor" })).toBeDisabled();
    expect(screen.getByLabelText(/^Grupo do agente/)).toBeDisabled();
    expect(screen.getByLabelText(/^Nome do risco/)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Incluir na lista" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Limpar seleção" })).toBeDisabled();
  });
});

describe("RiskPicker — risco fora da lista", () => {
  it("incluir no grupo mecânico acrescenta o risco já marcado ao catálogo do grupo", async () => {
    const user = userEvent.setup();
    const onSpy = jest.fn();
    render(<Harness onSpy={onSpy} />);

    await includeRisk(user, "mechanical", "Serra circular");

    const row = screen.getByRole("checkbox", { name: "Serra circular" });
    expect(row).toBeChecked();
    expect(screen.getByRole("group", { name: "Mecânico" })).toBeVisible();
    expect(onSpy).toHaveBeenLastCalledWith([
      { agentType: "mechanical", hazard: "Serra circular" },
    ]);
    expect(screen.getByLabelText(/^Nome do risco/)).toHaveValue("");
  });

  it("com 12 marcados, o incluído vira opção não marcada e o limite segue valendo", async () => {
    const user = userEvent.setup();
    const onSpy = jest.fn();
    render(<Harness initial={TWELVE} onSpy={onSpy} />);

    await includeRisk(user, "mechanical", "Serra circular");

    expect(onSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("checkbox", { name: "Serra circular" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Serra circular" })).toBeDisabled();
  });

  it("com 12 marcados, incluir um risco fora da lista avisa que entrou sem marcar", async () => {
    const user = userEvent.setup();
    render(<Harness initial={TWELVE} />);

    await includeRisk(user, "mechanical", "Serra circular");

    expect(
      screen.getByText("Incluído na lista sem marcar: o limite de 12 já foi atingido."),
    ).toHaveAttribute("role", "status");
  });

  it("o bloco fora da lista começa fechado, abre ao dar erro e não fecha ao digitar", async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    const custom = () => container.querySelectorAll("details")[7];

    expect(custom()).not.toHaveAttribute("open");
    await user.click(screen.getByText("Incluir risco fora da lista"));
    await user.type(screen.getByLabelText(/^Nome do risco/), "Algo");
    expect(custom()).toHaveAttribute("open");
    await user.click(screen.getByRole("button", { name: "Incluir na lista" }));
    expect(screen.getByText("Escolha o grupo do agente.")).toBeInTheDocument();
    expect(custom()).toHaveAttribute("open");
  });

  it("o incluído continua como opção depois de limpar a seleção", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await includeRisk(user, "physical", "Vibração de bancada");
    await user.click(screen.getByRole("button", { name: "Limpar seleção" }));

    expect(
      screen.getByRole("checkbox", { name: "Vibração de bancada" }),
    ).not.toBeChecked();
  });

  it("sem grupo escolhido mostra o erro no campo de grupo", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.type(screen.getByLabelText(/^Nome do risco/), "Algo");
    await user.click(screen.getByRole("button", { name: "Incluir na lista" }));

    expect(screen.getByText("Escolha o grupo do agente.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Grupo do agente/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("nome vazio mostra o erro no campo de nome", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.selectOptions(screen.getByLabelText(/^Grupo do agente/), "physical");
    await user.click(screen.getByRole("button", { name: "Incluir na lista" }));

    expect(screen.getByText("Informe o nome do risco.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Nome do risco/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("nome repetido do catálogo do grupo (ignora caixa e acento) mostra o erro", async () => {
    const user = userEvent.setup();
    const onSpy = jest.fn();
    render(<Harness onSpy={onSpy} />);

    await includeRisk(user, "physical", "  calor ");

    expect(screen.getByText("Esse risco já está na lista.")).toBeInTheDocument();
    expect(onSpy).not.toHaveBeenCalled();
  });

  it("nome já cadastrado no GES mostra o mesmo erro de repetido", async () => {
    const user = userEvent.setup();
    render(<Harness knownRisks={[{ agentType: "mechanical", hazard: "Prensa" }]} />);

    await includeRisk(user, "mechanical", "prensa");

    expect(screen.getByText("Esse risco já está na lista.")).toBeInTheDocument();
  });

  it("um incluído válido limpa os erros anteriores e o campo de nome", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Incluir na lista" }));
    expect(screen.getByText("Informe o nome do risco.")).toBeInTheDocument();

    await includeRisk(user, "physical", "Vibração de bancada");

    expect(screen.queryByText("Informe o nome do risco.")).toBeNull();
    expect(screen.queryByText("Escolha o grupo do agente.")).toBeNull();
    expect(screen.getByLabelText(/^Nome do risco/)).toHaveValue("");
  });
});

describe("RiskPicker — design system", () => {
  it("todo botão, select e input vem de _ui (sem elemento nativo solto)", () => {
    const { container } = render(
      <Harness
        initial={[{ agentType: "physical", hazard: "Ruído contínuo ou intermitente" }]}
      />,
    );

    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button).toHaveClass("hover-lift");

    const selects = [...container.querySelectorAll("select")];
    expect(selects).toHaveLength(1);
    for (const select of selects) expect(select).toHaveClass("rounded-field");

    const inputs = [...container.querySelectorAll("input")];
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) {
      if (input.type === "checkbox") expect(input).toHaveClass("accent-primary");
      else expect(input).toHaveClass("rounded-field");
    }

    expect(container.querySelectorAll("textarea")).toHaveLength(0);
  });
});
