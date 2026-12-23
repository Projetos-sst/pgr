const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { Ges } from "@/shared/domains/pgr/ges";
import { createGesAction, updateGesAction } from "@/shared/server/actions/pgr/ges";
import { addGesToPgrAction } from "@/shared/server/actions/pgr/pgr-ges";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";

import { GesForm } from "../ges-form";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const WORK_UNIT_ID = "22222222-2222-4222-8222-222222222222";
const PGR_ID = "55555555-5555-4555-8555-555555555555";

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
  deletedAt: null,
  deletedBy: null,
  previousVersionId: null,
  lineageId: null,
  versionNumber: 1,
  exposedWorkersInformed: null,
  exposedWorkersReason: null,
  exposedWorkersInformedBy: null,
  exposedWorkersInformedAt: null,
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

describe("GesForm — criação a partir de um PGR", () => {
  const NEW_ID = "44444444-4444-4444-8444-444444444444";

  async function submitNew(pgrId?: string) {
    jest.mocked(createGesAction).mockResolvedValue({
      ok: true,
      data: { ...GES, id: NEW_ID },
    });
    await act(async () => {
      render(
        <GesForm companies={COMPANIES} initialCompanyId={COMPANY_ID} pgrId={pgrId} />,
      );
    });
    await userEvent.click(screen.getByRole("button", { name: "Criar GES" }));
  }

  beforeEach(() => {
    mockRouter.push.mockClear();
    jest.mocked(addGesToPgrAction).mockReset();
    jest.mocked(createGesAction).mockReset();
  });

  it("vincula o GES novo ao PGR e abre a edição com returnTo", async () => {
    jest.mocked(addGesToPgrAction).mockResolvedValue({
      ok: true,
      data: { pgrId: PGR_ID, gesId: NEW_ID },
    });
    await submitNew(PGR_ID);

    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith(
        `/ges/${NEW_ID}/edit?returnTo=${encodeURIComponent(`/pgr/${PGR_ID}?tab=ges`)}`,
      ),
    );
    expect(addGesToPgrAction).toHaveBeenCalledWith(PGR_ID, { gesId: NEW_ID });
  });

  it("falha no vínculo mostra o aviso e não navega", async () => {
    jest.mocked(addGesToPgrAction).mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Sem permissão" },
    });
    await submitNew(PGR_ID);

    expect(await screen.findByText(/O GES foi criado/)).toBeInTheDocument();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("depois de falhar o vínculo, tentar de novo só vincula e não cria outro GES", async () => {
    jest
      .mocked(addGesToPgrAction)
      .mockResolvedValueOnce({ ok: false, error: { code: "UNKNOWN", message: "falhou" } })
      .mockResolvedValueOnce({ ok: true, data: { pgrId: PGR_ID, gesId: NEW_ID } });
    await submitNew(PGR_ID);
    await screen.findByText(/O GES foi criado/);

    await userEvent.click(await screen.findByRole("button", { name: "Vincular ao PGR" }));

    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith(
        `/ges/${NEW_ID}/edit?returnTo=${encodeURIComponent(`/pgr/${PGR_ID}?tab=ges`)}`,
      ),
    );
    expect(createGesAction).toHaveBeenCalledTimes(1);
    expect(addGesToPgrAction).toHaveBeenCalledTimes(2);
  });

  it("sem pgrId não vincula e segue para as funções", async () => {
    await submitNew();

    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith(`/ges/${NEW_ID}/edit#funcoes`),
    );
    expect(addGesToPgrAction).not.toHaveBeenCalled();
  });
});

describe("GesForm — edição volta ao returnTo", () => {
  beforeEach(() => {
    mockRouter.push.mockClear();
    jest.mocked(updateGesAction).mockReset();
  });

  it("salvar com returnTo volta a ele", async () => {
    const user = userEvent.setup();
    const back = `/pgr/${PGR_ID}?tab=ges`;
    jest.mocked(updateGesAction).mockResolvedValue({ ok: true, data: GES });
    await act(async () => {
      render(<GesForm companies={COMPANIES} ges={GES} returnTo={back} />);
    });

    await user.type(screen.getByLabelText(/^Nome do GES/), "x");
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith(back));
  });

  it("salvar sem returnTo volta à lista de GES", async () => {
    const user = userEvent.setup();
    jest.mocked(updateGesAction).mockResolvedValue({ ok: true, data: GES });
    await act(async () => {
      render(<GesForm companies={COMPANIES} ges={GES} />);
    });

    await user.type(screen.getByLabelText(/^Nome do GES/), "x");
    await user.click(screen.getByRole("button", { name: "Salvar alterações" }));

    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/ges"));
  });
});

describe("GesForm — nova unidade de obra sem perder o PGR ou o retorno", () => {
  function returnToOf(href: string | null) {
    return new URL(href ?? "", "http://x.invalid").searchParams.get("returnTo");
  }

  it("criando a partir de um PGR, a unidade volta ao GES novo com o pgrId", async () => {
    jest.mocked(searchWorkUnitOptionsAction).mockResolvedValue({
      ok: true,
      data: { items: [], hasMore: false },
    });
    await act(async () => {
      render(
        <GesForm companies={COMPANIES} initialCompanyId={COMPANY_ID} pgrId={PGR_ID} />,
      );
    });

    const link = await screen.findByRole("link", { name: "Cadastrar unidade de obra" });
    expect(returnToOf(link.getAttribute("href"))).toBe(
      `/ges/new?companyId=${COMPANY_ID}&pgrId=${PGR_ID}`,
    );
  });

  it("editando com returnTo, a unidade volta ao GES com o mesmo returnTo", async () => {
    jest.mocked(searchWorkUnitOptionsAction).mockResolvedValue({
      ok: true,
      data: { items: [], hasMore: false },
    });
    const back = `/pgr/${PGR_ID}?tab=ges`;
    await act(async () => {
      render(<GesForm companies={COMPANIES} ges={GES} returnTo={back} />);
    });

    const link = await screen.findByRole("link", { name: "Cadastrar unidade de obra" });
    expect(returnToOf(link.getAttribute("href"))).toBe(
      `/ges/${GES.id}/edit?returnTo=${encodeURIComponent(back)}`,
    );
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
      "Soma das funções vinculadas a este GES. Para mudar, altere a quantidade em Funções vinculadas ou ajuste em Número de expostos.",
    );
    expect(screen.getByRole("link", { name: "Funções vinculadas" })).toHaveAttribute(
      "href",
      "#funcoes",
    );
    expect(screen.getByRole("link", { name: "Número de expostos" })).toHaveAttribute(
      "href",
      "#expostos",
    );
  });

  it("com ajuste mostra o número informado e leva ao ajuste, não às funções", async () => {
    await act(async () => {
      render(
        <GesForm
          companies={COMPANIES}
          ges={GES}
          exposedWorkers={12}
          exposedComputed={3}
        />,
      );
    });

    const field = screen.getByLabelText("Nº de trabalhadores expostos");
    expect(field).toHaveValue("12");
    expect(field).toHaveAccessibleDescription(
      /^Número informado no ajuste \(a soma das funções dá 3\)/,
    );
    expect(screen.queryByRole("link", { name: "Funções vinculadas" })).toBeNull();
    expect(screen.getByRole("link", { name: "Número de expostos" })).toHaveAttribute(
      "href",
      "#expostos",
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
