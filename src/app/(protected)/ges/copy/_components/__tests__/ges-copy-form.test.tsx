const mockRouter = { refresh: jest.fn(), push: jest.fn() };

jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  searchCompanyOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/ges-copy", () => ({
  previewGesCopyAction: jest.fn(),
  copyGesAction: jest.fn(),
}));

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { GesCopyPreview } from "@/shared/domains/pgr/ges-copy";
import type {
  SelectOption,
  SelectOptionsPage,
} from "@/shared/domains/platform/select-options";
import { searchCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import { searchGesOptionsAction } from "@/shared/server/actions/pgr/ges";
import {
  copyGesAction,
  previewGesCopyAction,
} from "@/shared/server/actions/pgr/ges-copy";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";
import type { ActionResult } from "@/shared/server/result";

import { GesCopyForm } from "../ges-copy-form";

const SOURCE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COMPANY_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const COMPANY_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const UNIT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const ROLE_1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const ROLE_2 = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const NEW_ID = "99999999-9999-4999-8999-999999999999";
const PGR_ID = "88888888-8888-4888-8888-888888888888";

const COMPANIES: SelectOption[] = [
  { value: COMPANY_A, label: "Alfa Fictícia" },
  { value: COMPANY_B, label: "Beta Fictícia" },
];
const SOURCES: SelectOption[] = [{ value: SOURCE_ID, label: "GES Origem" }];
const UNITS: SelectOption[] = [{ value: UNIT_ID, label: "Obra Fictícia" }];

function optionsFor(items: SelectOption[]) {
  return async (input?: {
    q?: string;
    id?: string;
  }): Promise<ActionResult<SelectOptionsPage>> => ({
    ok: true,
    data: {
      items: input?.id ? items.filter((item) => item.value === input.id) : items,
      hasMore: false,
    },
  });
}

function previewFor(companyId: string | undefined): ActionResult<GesCopyPreview> {
  const atCompanyA = companyId === COMPANY_A;
  return {
    ok: true,
    data: {
      name: "GES Origem",
      companyId: COMPANY_A,
      companyName: "Alfa Fictícia",
      workUnitId: UNIT_ID,
      workUnitName: "Obra Fictícia",
      jobRoles: [
        {
          jobRoleId: ROLE_1,
          title: "Soldador",
          sourceWorkerCount: 8,
          existsAtDestination: atCompanyA,
        },
        {
          jobRoleId: ROLE_2,
          title: "Ajudante",
          sourceWorkerCount: 3,
          existsAtDestination: false,
        },
      ],
      riskCount: 4,
      measureCount: 6,
      epiCount: 2,
      skippedEpiCount: 1,
      nr17Count: 1,
      pendingAssessmentCount: 3,
    },
  };
}

type FormProps = Parameters<typeof GesCopyForm>[0];

async function renderForm(props: FormProps = {}) {
  await act(async () => {
    render(
      <GesCopyForm
        initialSourceId={SOURCE_ID}
        initialCompanyId={COMPANY_A}
        initialWorkUnitId={UNIT_ID}
        {...props}
      />,
    );
  });
  await screen.findByLabelText("Nº de trabalhadores de Soldador");
}

async function choose(label: string, option: string) {
  const user = userEvent.setup();
  const box = screen.getByRole("combobox", { name: label });
  box.focus();
  await user.keyboard("{ArrowDown}");
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(searchCompanyOptionsAction).mockImplementation(optionsFor(COMPANIES));
  jest.mocked(searchGesOptionsAction).mockImplementation(optionsFor(SOURCES));
  jest.mocked(searchWorkUnitOptionsAction).mockImplementation(optionsFor(UNITS));
  jest
    .mocked(previewGesCopyAction)
    .mockImplementation(async (_source, companyId) => previewFor(companyId));
  jest.mocked(copyGesAction).mockResolvedValue({
    ok: true,
    data: { id: NEW_ID, skippedEpis: 0 },
  });
});

describe("GesCopyForm", () => {
  it("envia a cópia com as quantidades informadas e vai para a edição do novo GES", async () => {
    const user = userEvent.setup();
    jest.mocked(copyGesAction).mockResolvedValue({
      ok: true,
      data: { id: NEW_ID, skippedEpis: 2 },
    });
    await renderForm();

    expect(screen.getByLabelText("Nome do GES")).toHaveValue("GES Origem");
    expect(screen.getByText(/Na origem: 8/)).toBeInTheDocument();
    expect(screen.getByText(/Já existe no destino/)).toBeInTheDocument();
    expect(screen.getByText(/Será criada no destino/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Nº de trabalhadores de Soldador"), "5");
    await user.type(screen.getByLabelText("Nº de trabalhadores de Ajudante"), "2");
    expect(screen.getByText("Trabalhadores expostos: 7")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Criar cópia" }));

    expect(copyGesAction).toHaveBeenCalledWith(SOURCE_ID, {
      companyId: COMPANY_A,
      workUnitId: UNIT_ID,
      name: "GES Origem",
      jobRoles: [
        { jobRoleId: ROLE_1, workerCount: "5" },
        { jobRoleId: ROLE_2, workerCount: "2" },
      ],
      pgrId: undefined,
    });
    expect(mockRouter.push).toHaveBeenCalledWith(
      `/ges/${NEW_ID}/edit?copied=1&skippedEpis=2`,
    );
  });

  it("sem EPIs pulados a edição não leva skippedEpis", async () => {
    const user = userEvent.setup();
    await renderForm();
    await user.type(screen.getByLabelText("Nº de trabalhadores de Soldador"), "1");
    await user.type(screen.getByLabelText("Nº de trabalhadores de Ajudante"), "1");
    await user.click(screen.getByRole("button", { name: "Criar cópia" }));

    expect(mockRouter.push).toHaveBeenCalledWith(`/ges/${NEW_ID}/edit?copied=1`);
  });

  it("quantidade vazia mostra erro no campo e não envia", async () => {
    const user = userEvent.setup();
    await renderForm();
    await user.type(screen.getByLabelText("Nº de trabalhadores de Soldador"), "5");
    await user.click(screen.getByRole("button", { name: "Criar cópia" }));

    expect(
      (
        await screen.findAllByText(
          "Informe o nº de trabalhadores de Ajudante (0 ou mais).",
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getByLabelText(/Nº de trabalhadores de Ajudante/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText(/Nº de trabalhadores de Soldador/)).not.toHaveAttribute(
      "aria-invalid",
    );
    expect(copyGesAction).not.toHaveBeenCalled();
  });

  it("o erro da quantidade some quando a pessoa corrige o campo", async () => {
    const user = userEvent.setup();
    await renderForm();
    await user.click(screen.getByRole("button", { name: "Criar cópia" }));
    const ajudante = screen.getByLabelText(/Nº de trabalhadores de Ajudante/);
    await waitFor(() => expect(ajudante).toHaveAttribute("aria-invalid", "true"));

    await user.type(ajudante, "3");

    expect(ajudante).not.toHaveAttribute("aria-invalid");
    expect(
      screen.queryAllByText("Informe o nº de trabalhadores de Ajudante (0 ou mais)."),
    ).toHaveLength(0);
  });

  it("0 não leva a função: vai no pedido com 0 e fora do total", async () => {
    const user = userEvent.setup();
    await renderForm();
    await user.type(screen.getByLabelText("Nº de trabalhadores de Soldador"), "0");
    await user.type(screen.getByLabelText("Nº de trabalhadores de Ajudante"), "4");

    expect(screen.getByText("Trabalhadores expostos: 4")).toBeInTheDocument();
    expect(screen.getAllByText(/Use 0 para não levar a função\./)).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Criar cópia" }));

    expect(copyGesAction).toHaveBeenCalledWith(
      SOURCE_ID,
      expect.objectContaining({
        jobRoles: [
          { jobRoleId: ROLE_1, workerCount: "0" },
          { jobRoleId: ROLE_2, workerCount: "4" },
        ],
      }),
    );
  });

  it("trocar a empresa de destino limpa a unidade e refaz a prévia", async () => {
    await renderForm();
    expect(screen.getByRole("combobox", { name: "Unidade de obra" })).toHaveValue(
      "Obra Fictícia",
    );

    await choose("Empresa", "Beta Fictícia");

    expect(previewGesCopyAction).toHaveBeenLastCalledWith(SOURCE_ID, COMPANY_B);
    expect(screen.getByRole("combobox", { name: "Unidade de obra" })).toHaveValue("");
    expect(await screen.findAllByText(/Será criada no destino/)).toHaveLength(2);
    expect(screen.queryByText(/Já existe no destino/)).not.toBeInTheDocument();
  });

  it("falha da prévia mostra erro e não diz que o GES não tem funções", async () => {
    jest.mocked(previewGesCopyAction).mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "falhou" },
    });
    await act(async () => {
      render(<GesCopyForm initialSourceId={SOURCE_ID} initialCompanyId={COMPANY_A} />);
    });

    expect(
      await screen.findByText(/Não foi possível carregar a prévia da cópia/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/não tem funções/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole("button", { name: "Criar cópia" }));
    expect(
      screen.getByText("Espere a prévia da cópia carregar para criar a cópia."),
    ).toBeInTheDocument();
    expect(copyGesAction).not.toHaveBeenCalled();
  });

  it("mostra as contagens, o aviso de revisão e os EPIs que ficam de fora", async () => {
    await renderForm();

    expect(
      screen.getByText(
        /4 riscos, 3 avaliações de risco, 1 avaliação NR-17, 6 medidas e 2 EPIs\./,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "As avaliações chegam pendentes de validação: só contam no PGR depois que você confirmar cada uma no novo GES.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Medições quantitativas não vão, e as medidas chegam sem responsável e prazo.",
      ),
    ).toBeVisible();
    expect(screen.getByText(/1 EPI fica de fora/)).toBeVisible();
  });

  it("origem sem avaliação não avisa de avaliação pendente", async () => {
    const base = previewFor(COMPANY_A);
    jest
      .mocked(previewGesCopyAction)
      .mockResolvedValue(
        base.ok
          ? { ok: true, data: { ...base.data, pendingAssessmentCount: 0, nr17Count: 0 } }
          : base,
      );
    await renderForm();

    expect(screen.getByText(/0 avaliações de risco, 0 avaliações NR-17/)).toBeVisible();
    expect(screen.queryByText(/chegam pendentes de validação/)).not.toBeInTheDocument();
  });

  it("com pgrId a empresa fica travada e o sucesso volta ao PGR", async () => {
    const user = userEvent.setup();
    await renderForm({ lockedCompanyName: "Alfa Fictícia", pgrId: PGR_ID });

    const company = screen.getByRole("combobox", { name: "Empresa" });
    expect(company).toBeDisabled();
    expect(company).toHaveValue("Alfa Fictícia");

    await user.type(screen.getByLabelText("Nº de trabalhadores de Soldador"), "3");
    await user.type(screen.getByLabelText("Nº de trabalhadores de Ajudante"), "1");
    await user.click(screen.getByRole("button", { name: "Criar cópia" }));

    expect(copyGesAction).toHaveBeenCalledWith(
      SOURCE_ID,
      expect.objectContaining({ companyId: COMPANY_A, pgrId: PGR_ID }),
    );
    expect(mockRouter.push).toHaveBeenCalledWith(
      `/pgr/${PGR_ID}?tab=ges&copied=${NEW_ID}`,
    );
  });

  it("sem GES escolhido, criar cópia pede o GES de origem no campo", async () => {
    const user = userEvent.setup();
    await act(async () => {
      render(<GesCopyForm initialCompanyId={COMPANY_A} />);
    });

    await user.click(screen.getByRole("button", { name: "Criar cópia" }));

    expect(
      (await screen.findAllByText("Escolha o GES de origem.")).length,
    ).toBeGreaterThan(0);
    expect(copyGesAction).not.toHaveBeenCalled();
  });

  it("mostra de qual empresa e unidade vem o GES escolhido", async () => {
    await renderForm();

    expect(await screen.findByText(/^Origem: /)).toBeInTheDocument();
  });

  it("erro do servidor por campo aparece no campo e o geral no resumo", async () => {
    const user = userEvent.setup();
    jest.mocked(copyGesAction).mockResolvedValueOnce({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Dados inválidos.",
        fields: { name: "Nome do GES deve ter no máximo 200 caracteres" },
      },
    });
    await renderForm();
    await user.type(screen.getByLabelText("Nº de trabalhadores de Soldador"), "1");
    await user.type(screen.getByLabelText("Nº de trabalhadores de Ajudante"), "1");
    await user.click(screen.getByRole("button", { name: "Criar cópia" }));

    await waitFor(() =>
      expect(screen.getByLabelText(/Nome do GES/)).toHaveAttribute(
        "aria-invalid",
        "true",
      ),
    );
    expect(mockRouter.push).not.toHaveBeenCalled();

    jest.mocked(copyGesAction).mockResolvedValueOnce({
      ok: false,
      error: { code: "FORBIDDEN", message: "Serviço PGR desligado." },
    });
    await user.click(await screen.findByRole("button", { name: "Criar cópia" }));

    expect(await screen.findByText("Serviço PGR desligado.")).toBeInTheDocument();
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("não usa select nem botão nativo solto", async () => {
    await renderForm();

    expect(document.querySelectorAll("select")).toHaveLength(0);
    const unnamed = screen
      .getAllByRole("button")
      .filter((button) => !button.hasAttribute("aria-label"));
    expect(unnamed.map((button) => button.textContent)).toEqual(["Criar cópia"]);
  });
});
