const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  listGesJobRolesAction: jest.fn(),
  listAvailableJobRolesAction: jest.fn(),
  addGesJobRoleAction: jest.fn(),
  updateGesJobRoleAction: jest.fn(),
  removeGesJobRoleAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/job-roles", () => ({
  createJobRoleAction: jest.fn(),
}));

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  addGesJobRoleAction,
  listAvailableJobRolesAction,
  listGesJobRolesAction,
  removeGesJobRoleAction,
  updateGesJobRoleAction,
} from "@/shared/server/actions/pgr/ges";
import { createJobRoleAction } from "@/shared/server/actions/pgr/job-roles";
import type { JobRole } from "@/shared/domains/pgr/job-roles";

import { ManageFunctions } from "../manage-functions";

const GES_ID = "33333333-3333-4333-8333-333333333333";
const COMPANY_ID = "11111111-1111-4111-8111-111111111111";

const mockedLinked = jest.mocked(listGesJobRolesAction);
const mockedAvailable = jest.mocked(listAvailableJobRolesAction);
const mockedAdd = jest.mocked(addGesJobRoleAction);
const mockedUpdate = jest.mocked(updateGesJobRoleAction);
const mockedRemove = jest.mocked(removeGesJobRoleAction);
const mockedCreate = jest.mocked(createJobRoleAction);

const PEDREIRO = {
  id: "l1",
  jobRoleId: "j1",
  title: "Pedreiro",
  workerCount: 2,
  workSchedule: null,
};
const SOLDADOR = {
  id: "l2",
  jobRoleId: "j2",
  title: "Soldador",
  workerCount: 3,
  workSchedule: null,
};

const CREATED_JOB_ROLE: JobRole = {
  id: "j2",
  orgId: "org-fake",
  companyId: COMPANY_ID,
  title: "Soldador",
  cbo: "7243-15",
  sector: "Obra",
  workSchedule: null,
  description: null,
  isActive: true,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

function readsOk(
  linked: (typeof PEDREIRO)[],
  available: { jobRoleId: string; title: string }[] = [],
) {
  mockedLinked.mockResolvedValue({ ok: true, data: linked });
  mockedAvailable.mockResolvedValue({ ok: true, data: available });
}

async function renderSection() {
  render(<ManageFunctions gesId={GES_ID} companyId={COMPANY_ID} />);
  await waitFor(() => expect(mockedLinked).toHaveBeenCalled());
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe("ManageFunctions — quantidade e total de expostos", () => {
  it("enquanto carrega, não mostra total de expostos zerado", async () => {
    let finish: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    mockedLinked.mockImplementation(async () => {
      await pending;
      return { ok: true, data: [PEDREIRO] };
    });
    mockedAvailable.mockResolvedValue({ ok: true, data: [] });
    await renderSection();

    expect(screen.getByText("Carregando funções…")).toBeInTheDocument();
    expect(screen.queryByText(/Trabalhadores expostos:/)).toBeNull();

    finish();
    expect(await screen.findByText(/Trabalhadores expostos:/)).toHaveTextContent(
      "Trabalhadores expostos: 2",
    );
  });

  it("falha ao carregar não mostra total de expostos", async () => {
    mockedLinked.mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "falhou" },
    });
    mockedAvailable.mockResolvedValue({ ok: true, data: [] });
    await renderSection();

    expect(
      await screen.findByText("Não foi possível carregar as funções deste GES."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Trabalhadores expostos:/)).toBeNull();
  });

  it("não atualiza a página só por carregar as funções", async () => {
    readsOk([PEDREIRO]);
    await renderSection();

    expect(await screen.findByText("Pedreiro")).toBeInTheDocument();
    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it("alterar a quantidade chama a action, atualiza a página e o total", async () => {
    readsOk([PEDREIRO]);
    mockedUpdate.mockResolvedValue({ ok: true, data: { id: PEDREIRO.id } });
    const user = userEvent.setup();
    await renderSection();

    const input = await screen.findByLabelText("Nº de trabalhadores de Pedreiro");
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
    expect(screen.getByText(/Trabalhadores expostos:/)).toHaveTextContent(
      "Trabalhadores expostos: 2",
    );

    readsOk([{ ...PEDREIRO, workerCount: 5 }]);
    await user.clear(input);
    await user.type(input, "5");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    await waitFor(() =>
      expect(mockedUpdate).toHaveBeenCalledWith(PEDREIRO.id, GES_ID, {
        workerCount: "5",
      }),
    );
    await waitFor(() => expect(mockRouter.refresh).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText(/Trabalhadores expostos:/)).toHaveTextContent(
        "Trabalhadores expostos: 5",
      ),
    );
    expect(screen.getByRole("button", { name: "Salvar" })).toBeDisabled();
  });

  it("cada linha tem um rótulo próprio para a quantidade", async () => {
    readsOk([PEDREIRO, SOLDADOR]);
    await renderSection();

    expect(await screen.findByLabelText("Nº de trabalhadores de Pedreiro")).toHaveValue(
      2,
    );
    expect(screen.getByLabelText("Nº de trabalhadores de Soldador")).toHaveValue(3);
  });

  it("o rótulo visível da quantidade é curto e não repete o nome da função", async () => {
    readsOk([PEDREIRO]);
    await renderSection();

    const input = await screen.findByLabelText("Nº de trabalhadores de Pedreiro");
    expect(input.closest("label")).toHaveTextContent(/^Nº de trabalhadores$/);
  });

  it("falha ao salvar não atualiza a página e mostra o erro", async () => {
    readsOk([PEDREIRO]);
    mockedUpdate.mockResolvedValue({
      ok: false,
      error: { code: "VALIDATION", message: "Dados inválidos." },
    });
    const user = userEvent.setup();
    await renderSection();

    const input = await screen.findByLabelText("Nº de trabalhadores de Pedreiro");
    await user.clear(input);
    await user.type(input, "7");
    await user.click(screen.getByRole("button", { name: "Salvar" }));

    expect(await screen.findByText("Dados inválidos.")).toBeInTheDocument();
    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it("adicionar e remover atualizam a página", async () => {
    readsOk([PEDREIRO], [{ jobRoleId: "j2", title: "Soldador" }]);
    mockedAdd.mockResolvedValue({ ok: true, data: { gesId: GES_ID } });
    mockedRemove.mockResolvedValue({ ok: true, data: { id: PEDREIRO.id } });
    const user = userEvent.setup();
    await renderSection();

    await user.selectOptions(
      await screen.findByRole("combobox", { name: /^Adicionar função/ }),
      "j2",
    );
    await user.click(screen.getByRole("button", { name: "Adicionar" }));
    await waitFor(() => expect(mockedAdd).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockRouter.refresh).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole("button", { name: "Remover" }));
    await waitFor(() => expect(mockedRemove).toHaveBeenCalledWith(PEDREIRO.id, GES_ID));
    await waitFor(() => expect(mockRouter.refresh).toHaveBeenCalledTimes(2));
  });

  it("sem funções vinculadas explica que o total é zero", async () => {
    readsOk([]);
    await renderSection();

    expect(
      await screen.findByText(
        "Nenhuma função vinculada. O GES fica com 0 trabalhadores expostos.",
      ),
    ).toBeInTheDocument();
  });
});

describe("ManageFunctions — criar função sem sair do GES", () => {
  it("o botão aparece mesmo havendo funções disponíveis", async () => {
    readsOk([], [{ jobRoleId: "j1", title: "Pedreiro" }]);
    await renderSection();

    expect(await screen.findByRole("button", { name: "Criar função" })).toBeEnabled();
  });

  it("cria pelo diálogo com a empresa e o GES corretos e mostra a função vinculada", async () => {
    readsOk([]);
    mockedCreate.mockResolvedValue({ ok: true, data: CREATED_JOB_ROLE });
    const user = userEvent.setup();
    await renderSection();

    await user.click(await screen.findByRole("button", { name: "Criar função" }));
    const dialog = await screen.findByRole("dialog", { name: "Criar função" });
    await user.type(within(dialog).getByLabelText(/^Função/), "Soldador");
    await user.type(within(dialog).getByLabelText("CBO"), "7243-15");
    await user.type(within(dialog).getByLabelText("Setor"), "Obra");
    const count = within(dialog).getByLabelText("Nº de trabalhadores");
    await user.clear(count);
    await user.type(count, "3");

    readsOk([SOLDADOR]);
    await user.click(within(dialog).getByRole("button", { name: "Criar e vincular" }));

    await waitFor(() =>
      expect(mockedCreate).toHaveBeenCalledWith({
        companyId: COMPANY_ID,
        title: "Soldador",
        cbo: "7243-15",
        sector: "Obra",
        gesId: GES_ID,
        workerCount: "3",
        isActive: "true",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Soldador")).toBeInTheDocument();
    expect(mockRouter.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Trabalhadores expostos:/)).toHaveTextContent(
      "Trabalhadores expostos: 3",
    );

    await user.click(screen.getByRole("button", { name: "Criar função" }));
    const reopened = await screen.findByRole("dialog", { name: "Criar função" });
    expect(within(reopened).getByLabelText(/^Função/)).toHaveValue("");
    expect(within(reopened).getByLabelText("CBO")).toHaveValue("");
    expect(within(reopened).getByLabelText("Setor")).toHaveValue("");
    expect(within(reopened).getByLabelText("Nº de trabalhadores")).toHaveValue(1);
  });

  it("função duplicada na empresa mostra a mensagem no campo Função", async () => {
    readsOk([]);
    mockedCreate.mockResolvedValue({
      ok: false,
      error: { code: "DUPLICATE", message: "Registro já existe neste escritório." },
    });
    const user = userEvent.setup();
    await renderSection();

    await user.click(await screen.findByRole("button", { name: "Criar função" }));
    const dialog = await screen.findByRole("dialog", { name: "Criar função" });
    await user.type(within(dialog).getByLabelText(/^Função/), "Pedreiro");
    await user.click(within(dialog).getByRole("button", { name: "Criar e vincular" }));

    expect(
      await within(dialog).findByText(
        "Já existe uma função com esse nome nesta empresa. Se ela ainda não estiver no GES, escolha em Adicionar função.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Criar função" })).toBeInTheDocument();
    expect(mockRouter.refresh).not.toHaveBeenCalled();
  });

  it("erros por campo ficam nos campos e o erro sem campo vai para o resumo", async () => {
    readsOk([]);
    mockedCreate.mockResolvedValue({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Dados inválidos.",
        fields: { title: "Função é obrigatório", companyId: "Empresa é obrigatória" },
      },
    });
    const user = userEvent.setup();
    await renderSection();

    await user.click(await screen.findByRole("button", { name: "Criar função" }));
    const dialog = await screen.findByRole("dialog", { name: "Criar função" });
    await user.click(within(dialog).getByRole("button", { name: "Criar e vincular" }));

    expect(await within(dialog).findAllByText("Função é obrigatório")).not.toHaveLength(
      0,
    );
    expect(within(dialog).getByText("Empresa é obrigatória")).toBeInTheDocument();
  });

  it("quantidade inválida mostra a mensagem no campo e não envia", async () => {
    readsOk([]);
    const user = userEvent.setup();
    await renderSection();

    await user.click(await screen.findByRole("button", { name: "Criar função" }));
    const dialog = await screen.findByRole("dialog", { name: "Criar função" });
    await user.type(within(dialog).getByLabelText(/^Função/), "Servente");
    const count = within(dialog).getByLabelText("Nº de trabalhadores");
    for (const invalid of ["0", "-2", "1.5", ""]) {
      await user.clear(count);
      if (invalid) await user.type(count, invalid);
      await user.click(within(dialog).getByRole("button", { name: "Criar e vincular" }));
      expect(
        await within(dialog).findByText("Informe um número inteiro maior que zero."),
      ).toBeInTheDocument();
    }
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it("cancelar descarta o que foi digitado", async () => {
    readsOk([]);
    const user = userEvent.setup();
    await renderSection();

    await user.click(await screen.findByRole("button", { name: "Criar função" }));
    let dialog = await screen.findByRole("dialog", { name: "Criar função" });
    await user.type(within(dialog).getByLabelText(/^Função/), "Rascunho");
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Criar função" }));
    dialog = await screen.findByRole("dialog", { name: "Criar função" });
    expect(within(dialog).getByLabelText(/^Função/)).toHaveValue("");
  });
});
