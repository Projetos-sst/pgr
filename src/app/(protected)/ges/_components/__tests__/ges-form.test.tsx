const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Ges } from "@/shared/domains/pgr/ges";
import { updateGesAction } from "@/shared/server/actions/pgr/ges";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";

import { GesForm } from "../ges-form";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const WORK_UNIT_ID = "22222222-2222-4222-8222-222222222222";

const GES: Ges = {
  id: "33333333-3333-4333-8333-333333333333",
  orgId: "org-fake",
  companyId: COMPANY_ID,
  workUnitId: WORK_UNIT_ID,
  name: "Soldagem Fictícia",
  processDescription: null,
  constructionType: null,
  ceilingHeight: null,
  floor: null,
  roof: null,
  lighting: null,
  ventilation: null,
  otherCharacteristics: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

const COMPANIES = [
  {
    id: COMPANY_ID,
    razaoSocial: "Alfa Fictícia Ltda",
    zipCode: null,
    street: null,
    number: null,
    complement: null,
    district: null,
    city: null,
    state: null,
  },
];

beforeEach(() => {
  jest.mocked(searchWorkUnitOptionsAction).mockResolvedValue({
    ok: true,
    data: { items: [{ value: WORK_UNIT_ID, label: "Obra Fictícia" }], hasMore: false },
  });
});

async function renderForm(exposedWorkers: number) {
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(
      <GesForm companies={COMPANIES} ges={GES} exposedWorkers={exposedWorkers} />,
    );
  });
  return view;
}

async function renderDirtyForm(onDirtyChange: (dirty: boolean) => void) {
  await act(async () => {
    render(<GesForm companies={COMPANIES} ges={GES} onDirtyChange={onDirtyChange} />);
  });
}

describe("GesForm — alteração não salva", () => {
  it("não avisa nada ao abrir sem alterar", async () => {
    const onDirtyChange = jest.fn();
    await renderDirtyForm(onDirtyChange);

    expect(onDirtyChange).not.toHaveBeenCalled();
  });

  it("mudar um campo avisa true uma vez; digitar mais não repete a chamada", async () => {
    const user = userEvent.setup();
    const onDirtyChange = jest.fn();
    await renderDirtyForm(onDirtyChange);

    const name = screen.getByLabelText(/^Nome do GES/);
    await user.type(name, "x");
    await user.type(name, "y");

    expect(onDirtyChange).toHaveBeenCalledTimes(1);
    expect(onDirtyChange).toHaveBeenCalledWith(true);
  });

  it("voltar ao valor salvo avisa false", async () => {
    const user = userEvent.setup();
    const onDirtyChange = jest.fn();
    await renderDirtyForm(onDirtyChange);

    const name = screen.getByLabelText(/^Nome do GES/);
    await user.type(name, "x");
    await user.type(name, "{backspace}");

    expect(onDirtyChange).toHaveBeenNthCalledWith(1, true);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(onDirtyChange).toHaveBeenCalledTimes(2);
  });

  it("salvar com sucesso avisa false", async () => {
    const user = userEvent.setup();
    const onDirtyChange = jest.fn();
    jest.mocked(updateGesAction).mockResolvedValue({ ok: true, data: GES });
    await renderDirtyForm(onDirtyChange);

    await user.type(screen.getByLabelText(/^Nome do GES/), "x");
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    expect(onDirtyChange).toHaveBeenNthCalledWith(1, true);
    expect(onDirtyChange).toHaveBeenCalledTimes(2);
  });

  it("falha ao salvar mantém a alteração", async () => {
    const user = userEvent.setup();
    const onDirtyChange = jest.fn();
    jest.mocked(updateGesAction).mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "falhou" },
    });
    await renderDirtyForm(onDirtyChange);

    await user.type(screen.getByLabelText(/^Nome do GES/), "x");
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(updateGesAction).toHaveBeenCalled());
    expect(onDirtyChange).toHaveBeenCalledTimes(1);
    expect(onDirtyChange).toHaveBeenCalledWith(true);
  });
});

describe("GesForm — nº de trabalhadores expostos", () => {
  it("explica que é a soma das funções e leva à seção de funções", async () => {
    await renderForm(7);

    const field = screen.getByLabelText("Nº de trabalhadores expostos");
    expect(field).toHaveValue("7");
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveAccessibleDescription(
      /^Soma das funções vinculadas a este GES\. Para mudar, altere a quantidade em Funções vinculadas/,
    );
    expect(
      screen.getByText(/Soma das funções vinculadas a este GES\./),
    ).toHaveTextContent(
      "Soma das funções vinculadas a este GES. Para mudar, altere a quantidade em Funções vinculadas.",
    );
    expect(screen.getByRole("link", { name: "Funções vinculadas" })).toHaveAttribute(
      "href",
      "#funcoes",
    );
  });

  it("atualiza o número com a nova prop sem perder o que foi digitado", async () => {
    const user = userEvent.setup();
    const view = await renderForm(2);

    const name = screen.getByLabelText(/^Nome do GES/);
    await user.clear(name);
    await user.type(name, "Nome em edição");

    await act(async () => {
      view?.rerender(<GesForm companies={COMPANIES} ges={GES} exposedWorkers={9} />);
    });

    expect(screen.getByLabelText("Nº de trabalhadores expostos")).toHaveValue("9");
    expect(screen.getByLabelText(/^Nome do GES/)).toHaveValue("Nome em edição");
  });
});
