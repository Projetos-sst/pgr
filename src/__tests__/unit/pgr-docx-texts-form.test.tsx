import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh }),
}));

const mockSave = jest.fn();
jest.mock("@/shared/server/actions/pgr/pgr-docx-texts", () => ({
  savePgrDocxTextVersionAction: (pgrId: string, input: unknown) => mockSave(pgrId, input),
}));

const mockFill = jest.fn();
jest.mock("@/shared/server/actions/pgr/ai-pgr-texts-fill", () => ({
  fillPgrTextsAction: (pgrId: string) => mockFill(pgrId),
}));

import { PgrDocxTextsForm } from "@/app/(protected)/pgr/[id]/texts/texts-form";
import { AI_REVIEW_DISMISSED_KEY } from "@/shared/domains/platform/ai-review";
import { OBJECTIVE_NORMATIVE_HEAD } from "@/shared/domains/pgr/ai-pgr-texts-fill";
import { editableTextGroups } from "@/shared/domains/pgr/pgr-docx/text-overrides";
import { DEFAULT_TITLES } from "@/shared/domains/pgr/pgr-docx/defaults";

const PGR_ID = "11111111-1111-4111-8111-111111111111";
const SCREEN_DIR = path.join(process.cwd(), "src/app/(protected)/pgr/[id]/texts");

function renderForm() {
  return render(
    <PgrDocxTextsForm
      pgrId={PGR_ID}
      groups={editableTextGroups({ titles: { objective: "2 - PROPÓSITO" } })}
    />,
  );
}

describe("tela de textos padrão do PGR", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("mostra o valor atual de cada campo e marca o que já difere do padrão", () => {
    renderForm();
    expect(screen.getByLabelText(DEFAULT_TITLES.introduction)).toHaveValue(
      DEFAULT_TITLES.introduction,
    );
    expect(screen.getByLabelText(`${DEFAULT_TITLES.objective} (alterado)`)).toHaveValue(
      "2 - PROPÓSITO",
    );
  });

  it("envia o motivo e os valores dos campos agrupados por seção", async () => {
    mockSave.mockResolvedValue({
      ok: true,
      data: { id: "v1", version: 3, textsSha256: "a".repeat(64) },
    });
    renderForm();
    fireEvent.change(screen.getByLabelText(DEFAULT_TITLES.introduction), {
      target: { value: "1 - ABERTURA" },
    });
    fireEvent.change(screen.getByLabelText(/Motivo da alteração/), {
      target: { value: "Pedido do responsável" },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Salvar nova versão dos textos" }),
      );
    });
    expect(mockSave).toHaveBeenCalledTimes(1);
    const [pgrId, input] = mockSave.mock.calls[0];
    expect(pgrId).toBe(PGR_ID);
    expect(input.reason).toBe("Pedido do responsável");
    expect(input.overrides.titles.introduction).toBe("1 - ABERTURA");
    expect(input.overrides.titles.objective).toBe("2 - PROPÓSITO");
    expect(Object.keys(input.overrides)).toEqual(["titles", "texts", "labels"]);
    expect(await screen.findByRole("status")).toHaveTextContent("Versão 3 salva");
    expect(mockRefresh).toHaveBeenCalled();
  });

  it("mostra a mensagem do servidor quando o salvamento é recusado", async () => {
    mockSave.mockResolvedValue({
      ok: false,
      error: { code: "ALREADY_SIGNED", message: "PGR assinado não pode ser alterado." },
    });
    renderForm();
    fireEvent.change(screen.getByLabelText(/Motivo da alteração/), {
      target: { value: "Tentativa" },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Salvar nova versão dos textos" }),
      );
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "PGR assinado não pode ser alterado.",
    );
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("a pasta da tela só usa campos do design system, nenhum campo nativo", () => {
    const sources = readdirSync(SCREEN_DIR).filter((file) => file.endsWith(".tsx"));
    expect(sources.length).toBeGreaterThan(0);
    for (const file of sources) {
      const source = readFileSync(path.join(SCREEN_DIR, file), "utf8");
      expect(source).not.toMatch(/<(input|select|textarea|button)[\s>]/);
    }
  });
});

describe("tela de textos do PGR — preencher com a IA pgr-e", () => {
  const BADGE = "Preenchido pela IA pgr-e";
  const introLabel = `Texto de ${DEFAULT_TITLES.introduction}`;
  const objectiveLabel = `Texto de ${DEFAULT_TITLES.objective}`;
  const texts = {
    introduction: "{empresa}, do ramo de atendimento ao público, apresenta o PGR.",
    objectiveScope: "O PGR é implementado na filial de atendimento.",
  };

  function renderTexts(overrides = {}) {
    return render(
      <PgrDocxTextsForm pgrId={PGR_ID} groups={editableTextGroups(overrides)} />,
    );
  }

  async function fillWithAi() {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    });
    await waitFor(() => expect(mockFill).toHaveBeenCalledWith(PGR_ID));
  }

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem(AI_REVIEW_DISMISSED_KEY, "true");
    mockFill.mockResolvedValue({ ok: true, data: { texts } });
    mockSave.mockResolvedValue({
      ok: true,
      data: { id: "v1", version: 1, textsSha256: "a".repeat(64) },
    });
  });

  it("mostra o aviso obrigatório antes de chamar a IA quando ele não foi dispensado", async () => {
    localStorage.clear();
    renderTexts();

    fireEvent.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));

    expect(mockFill).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Entendi, preencher" }));
    });
    await waitFor(() => expect(mockFill).toHaveBeenCalledWith(PGR_ID));
  });

  it("preenche introdução e objetivo, com a parte normativa literal, e marca os dois", async () => {
    renderTexts();

    await fillWithAi();

    await waitFor(() =>
      expect(screen.getByLabelText(introLabel)).toHaveValue(texts.introduction),
    );
    expect(screen.getByLabelText(objectiveLabel)).toHaveValue(
      `${OBJECTIVE_NORMATIVE_HEAD}\n${texts.objectiveScope}`,
    );
    expect(screen.getAllByText(BADGE)).toHaveLength(2);
  });

  it("não sobrescreve texto que já foi alterado neste PGR", async () => {
    renderTexts({ texts: { introduction: "Introdução escrita pela pessoa." } });

    await fillWithAi();

    await waitFor(() => expect(screen.getAllByText(BADGE)).toHaveLength(1));
    expect(screen.getByLabelText(`${introLabel} (alterado)`)).toHaveValue(
      "Introdução escrita pela pessoa.",
    );
    expect(
      screen.getByText(/adaptou o fim do objetivo\. Manteve a introdução/),
    ).toBeInTheDocument();
  });

  it("com introdução e objetivo já alterados, o botão já vem desabilitado e explica", () => {
    renderTexts({
      texts: { introduction: "Introdução própria.", objective: "Objetivo próprio." },
    });

    expect(screen.getByRole("button", { name: "Preencher com IA pgr-e" })).toBeDisabled();
    expect(screen.getByText(/já foram alterados neste PGR/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mockFill).not.toHaveBeenCalled();
  });

  it("mostra o trecho que a IA escreveu no objetivo e diz o que foi adaptado", async () => {
    renderTexts();

    await fillWithAi();

    expect(
      await screen.findByText(/adaptou a introdução e o fim do objetivo\. Revise/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Trecho escrito pela IA: O PGR é implementado na filial/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/já foram alterados neste PGR/)).not.toBeInTheDocument();
  });

  it("o que a pessoa digita enquanto a IA responde não é sobrescrito", async () => {
    let resolveFill: (value: unknown) => void = () => {};
    mockFill.mockReturnValue(
      new Promise((resolve) => {
        resolveFill = resolve;
      }),
    );
    renderTexts();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Preencher com IA pgr-e" }));
    });

    fireEvent.change(screen.getByLabelText(introLabel), {
      target: { value: "Introdução digitada durante a espera." },
    });
    await act(async () => resolveFill({ ok: true, data: { texts } }));

    await waitFor(() => expect(screen.getAllByText(BADGE)).toHaveLength(1));
    expect(screen.getByLabelText(introLabel)).toHaveValue(
      "Introdução digitada durante a espera.",
    );
  });

  it("tira a marca do texto que a pessoa editou", async () => {
    renderTexts();
    await fillWithAi();
    await waitFor(() => expect(screen.getAllByText(BADGE)).toHaveLength(2));

    fireEvent.change(screen.getByLabelText(introLabel), { target: { value: "Outro." } });

    expect(screen.getAllByText(BADGE)).toHaveLength(1);
  });

  it("pede confirmação antes de salvar o que a IA preencheu e salva o texto revisado", async () => {
    renderTexts();
    await fillWithAi();
    await waitFor(() => expect(screen.getAllByText(BADGE)).toHaveLength(2));
    fireEvent.change(screen.getByLabelText(/Motivo da alteração/), {
      target: { value: "Adaptar à atividade" },
    });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Salvar nova versão dos textos" }),
      );
    });

    expect(mockSave).not.toHaveBeenCalled();
    expect(
      screen.getByText("Confirmar conteúdo preenchido pela IA pgr-e"),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Confirmar e salvar" }));
    });
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    const [, input] = mockSave.mock.calls[0];
    expect(input.reason).toBe("Adaptar à atividade");
    expect(input.overrides.texts.introduction).toBe(texts.introduction);
    expect(input.overrides.texts.objective).toBe(
      `${OBJECTIVE_NORMATIVE_HEAD}\n${texts.objectiveScope}`,
    );
  });

  it("explica a cota mensal estourada sem mostrar o código", async () => {
    mockFill.mockResolvedValue({
      ok: false,
      error: { code: "QUOTA_EXCEEDED", message: "QUOTA_EXCEEDED" },
    });
    renderTexts();

    await fillWithAi();

    expect(await screen.findByText(/limite mensal/)).toBeInTheDocument();
    expect(screen.queryByText("QUOTA_EXCEEDED")).not.toBeInTheDocument();
  });

  it("avisa quando a IA não devolve texto aproveitável", async () => {
    mockFill.mockResolvedValue({ ok: true, data: { texts: null } });
    renderTexts();

    await fillWithAi();

    expect(await screen.findByText(/não conseguiu adaptar/)).toBeInTheDocument();
  });
});
