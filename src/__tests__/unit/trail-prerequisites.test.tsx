/**
 * F8 · P2 — pré-requisitos sem beco: o Novo risco explica as empresas que somem do
 * seletor (G-07/U-02), o GES leva à nova unidade de obra e mostra o motivo do botão
 * desabilitado (G-12/U-03), e a gestão de funções vazia oferece "Criar função" (G-11).
 * Erro de leitura nunca aparece como vazio. Fictício.
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import NewRiskPage from "@/app/(protected)/risks/new/page";
import { GesForm } from "@/app/(protected)/ges/_components/ges-form";
import { ManageFunctions } from "@/app/(protected)/ges/[id]/_components/manage-functions";
import { JobRoleForm } from "@/app/(protected)/job-roles/_components/job-role-form";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listCompanyOptionsAction } from "@/shared/server/actions/pgr/companies";
import {
  listAvailableJobRolesAction,
  listGesJobRolesAction,
} from "@/shared/server/actions/pgr/ges";
import { searchWorkUnitOptionsAction } from "@/shared/server/actions/pgr/work-units";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/companies", () => ({
  listCompanyOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/risks", () => ({ getRiskAction: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  getGesAction: jest.fn(),
  createGesAction: jest.fn(),
  updateGesAction: jest.fn(),
  listGesJobRolesAction: jest.fn(),
  listAvailableJobRolesAction: jest.fn(),
  addGesJobRoleAction: jest.fn(),
  updateGesJobRoleAction: jest.fn(),
  removeGesJobRoleAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/job-roles", () => ({
  createJobRoleAction: jest.fn(),
  updateJobRoleAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/work-units", () => ({
  searchWorkUnitOptionsAction: jest.fn(),
}));
jest.mock("@/app/(protected)/risks/_components/risk-form", () => ({
  RiskForm: ({ companies }: { companies: { razaoSocial: string }[] }) => (
    <ul aria-label="Empresas do seletor">
      {companies.map((c) => (
        <li key={c.razaoSocial}>{c.razaoSocial}</li>
      ))}
    </ul>
  ),
}));
jest.mock("@/app/(protected)/_components/onboarding-tip", () => ({
  OnboardingTip: () => null,
}));

const option = (id: string, razaoSocial: string) => ({
  id,
  razaoSocial,
  zipCode: null,
  street: null,
  number: null,
  complement: null,
  district: null,
  city: null,
  state: null,
});
const A = option("a1111111-1111-4111-8111-111111111111", "Alfa Fictícia Ltda");
const B = option("b2222222-2222-4222-8222-222222222222", "Beta Fictícia Ltda");
const GES_ID = "c3333333-3333-4333-8333-333333333333";

describe("Novo risco — empresas sem o serviço PGR", () => {
  function mockOptions(pgr: unknown, all: unknown) {
    (listCompanyOptionsAction as jest.Mock).mockImplementation((module?: string) =>
      Promise.resolve(module === "pgr" ? pgr : all),
    );
  }
  async function renderPage(role: "owner" | "collaborator") {
    (requireOfficeStaffPage as jest.Mock).mockResolvedValue({ role, tenantId: "org_a" });
    render(await NewRiskPage({ searchParams: Promise.resolve({}) }));
  }

  it("administrador: explica o motivo e leva a Serviços de cada empresa", async () => {
    mockOptions({ ok: true, data: [A] }, { ok: true, data: [A, B] });
    await renderPage("owner");

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(
      /1 empresa cadastrada não aparece no seletor do Novo risco porque o serviço PGR não está habilitado/,
    );
    expect(status).toHaveTextContent(/para cadastrar riscos/);
    expect(
      within(status).getByRole("link", { name: `Habilitar PGR para ${B.razaoSocial}` }),
    ).toHaveAttribute("href", `/companies/${B.id}/services`);
    expect(
      within(screen.getByRole("list", { name: "Empresas do seletor" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(1);
  });

  it("colaborador: o motivo e a quem pedir, sem link para Serviços", async () => {
    mockOptions({ ok: true, data: [] }, { ok: true, data: [A, B] });
    await renderPage("collaborator");

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/Peça ao administrador do escritório/);
    expect(within(status).queryByRole("link")).toBeNull();
  });

  it("erro ao carregar as empresas: alerta, não um seletor vazio calado", async () => {
    mockOptions(
      { ok: false, error: { code: "FORBIDDEN", message: "x" } },
      { ok: true, data: [A] },
    );
    await renderPage("owner");

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Não foi possível carregar as empresas/,
    );
    expect(screen.queryByText(/não aparece/)).toBeNull();
  });

  it("todas habilitadas: sem aviso", async () => {
    mockOptions({ ok: true, data: [A, B] }, { ok: true, data: [A, B] });
    await renderPage("owner");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("GES — unidade de obra como pré-requisito", () => {
  // F8 · P11: a unidade de obra virou Combobox com busca no servidor; a 1ª página da mesma
  // busca diz se a empresa tem alguma unidade (pré-requisito do GES).
  const mockedUnits = searchWorkUnitOptionsAction as jest.Mock;
  const unitsPage = (items: { value: string; label: string }[]) => ({
    ok: true,
    data: { items, hasMore: false },
  });
  beforeEach(() => mockedUnits.mockReset());

  async function chooseCompany() {
    render(<GesForm companies={[A]} />);
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: /^Empresa/ }), {
        target: { value: A.id },
      });
    });
  }

  it("empresa sem unidade: link para cadastrar a unidade e botão desabilitado com o motivo", async () => {
    mockedUnits.mockResolvedValue(unitsPage([]));
    await chooseCompany();

    expect(
      await screen.findByRole("link", { name: "Cadastrar unidade de obra" }),
    ).toHaveAttribute(
      "href",
      // F8 · P3: a unidade nova volta para este GES com a empresa já escolhida.
      `/work-units/new?companyId=${A.id}` +
        `&returnTo=${encodeURIComponent(`/ges/new?companyId=${A.id}`)}`,
    );
    const button = screen.getByRole("button", { name: "Criar GES" });
    expect(button).toBeDisabled();
    expect(button).not.toHaveTextContent("Salvando");
    const reasonId = button.getAttribute("aria-describedby");
    expect(reasonId).toBeTruthy();
    expect(document.getElementById(reasonId!)).toHaveTextContent(
      "Para criar o GES, a empresa precisa de ao menos uma unidade de obra.",
    );
  });

  it("falha ao carregar as unidades: alerta com Tentar novamente, nunca 'não tem unidade'", async () => {
    mockedUnits.mockResolvedValueOnce({
      ok: false,
      error: { code: "FORBIDDEN", message: "x" },
    });
    await chooseCompany();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Não foi possível carregar as unidades de obra/);
    expect(screen.queryByText(/ainda não tem unidade de obra/)).toBeNull();
    expect(screen.getByRole("button", { name: "Criar GES" })).toBeDisabled();

    mockedUnits.mockResolvedValueOnce(
      unitsPage([{ value: "wu1", label: "Obra Fictícia" }]),
    );
    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Tentar novamente" }));
    });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("button", { name: "Criar GES" })).toBeEnabled();
  });

  it("empresa com unidade: sem aviso e botão habilitado", async () => {
    mockedUnits.mockResolvedValue(unitsPage([{ value: "wu1", label: "Obra Fictícia" }]));
    await chooseCompany();

    await waitFor(() => expect(mockedUnits).toHaveBeenCalledWith({ companyId: A.id }));
    // As opções vêm do Combobox, filtradas pela empresa escolhida.
    await act(async () => {
      fireEvent.click(screen.getByRole("combobox", { name: /^Unidade de obra/ }));
    });
    await screen.findByRole("option", { name: "Obra Fictícia" });
    expect(mockedUnits).toHaveBeenLastCalledWith({ q: "", companyId: A.id });
    expect(screen.queryByText(/ainda não tem unidade de obra/)).toBeNull();
    const button = screen.getByRole("button", { name: "Criar GES" });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-describedby");
  });
});

describe("GES — funções vinculadas", () => {
  const mockedLinked = listGesJobRolesAction as jest.Mock;
  const mockedAvailable = listAvailableJobRolesAction as jest.Mock;
  // F8 · P3: salvar a função volta para as funções deste GES.
  const createHref =
    `/job-roles/new?companyId=${A.id}&gesId=${GES_ID}` +
    `&returnTo=${encodeURIComponent(`/ges/${GES_ID}/edit#funcoes`)}`;

  async function renderSection() {
    await act(async () => {
      render(<ManageFunctions gesId={GES_ID} companyId={A.id} />);
    });
  }

  it("empresa sem funções: explica e oferece 'Criar função' já com a empresa e o GES", async () => {
    mockedLinked.mockResolvedValue({ ok: true, data: [] });
    mockedAvailable.mockResolvedValue({ ok: true, data: [] });
    await renderSection();

    expect(
      screen.getByText(/A empresa deste GES ainda não tem funções cadastradas/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Criar função" })).toHaveAttribute(
      "href",
      createHref,
    );
  });

  it("todas já vinculadas: diz isso e oferece criar outra", async () => {
    mockedLinked.mockResolvedValue({
      ok: true,
      data: [{ id: "l1", jobRoleId: "j1", title: "Pedreiro", workerCount: 2 }],
    });
    mockedAvailable.mockResolvedValue({ ok: true, data: [] });
    await renderSection();

    expect(
      screen.getByText(/Todas as funções da empresa já estão vinculadas/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Criar função" })).toHaveAttribute(
      "href",
      createHref,
    );
  });

  it("GES aberto pela Trilha: 'Criar função' volta às funções sem perder a Trilha", async () => {
    mockedLinked.mockResolvedValue({ ok: true, data: [] });
    mockedAvailable.mockResolvedValue({ ok: true, data: [] });
    await act(async () => {
      render(<ManageFunctions gesId={GES_ID} companyId={A.id} onboarding />);
    });

    expect(screen.getByRole("link", { name: "Criar função" })).toHaveAttribute(
      "href",
      `/job-roles/new?companyId=${A.id}&gesId=${GES_ID}` +
        `&returnTo=${encodeURIComponent(`/ges/${GES_ID}/edit?onboarding=1#funcoes`)}`,
    );
  });

  it("falha de leitura: alerta com Tentar novamente; nem 'nenhuma função' nem CTA", async () => {
    mockedLinked.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "x" },
    });
    mockedAvailable.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "x" },
    });
    await renderSection();

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Não foi possível carregar as funções/,
    );
    expect(screen.queryByText(/Nenhuma função vinculada/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Criar função" })).toBeNull();
  });

  it("há funções disponíveis: sem CTA de criação", async () => {
    mockedLinked.mockResolvedValue({ ok: true, data: [] });
    mockedAvailable.mockResolvedValue({
      ok: true,
      data: [{ jobRoleId: "j1", title: "Pedreiro" }],
    });
    await renderSection();

    expect(screen.getByRole("option", { name: "Pedreiro" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Criar função" })).toBeNull();
  });

  it("revisão Nit-2: falha só na lista vinculada → nunca 'ainda não tem funções'", async () => {
    mockedLinked.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "x" },
    });
    mockedAvailable.mockResolvedValue({ ok: true, data: [] });
    await renderSection();

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(/ainda não tem funções cadastradas/)).toBeNull();
    expect(screen.queryByText(/já estão vinculadas/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Criar função" })).toBeNull();
  });
});

describe("Nova função — GES da mesma empresa (revisão P2-3)", () => {
  const GES = [
    { id: "g-a", name: "GES da Alfa", companyId: A.id },
    { id: "g-b", name: "GES da Beta", companyId: B.id },
  ];
  const gesSelect = () => screen.getByRole("combobox", { name: /^GES/ });
  const gesNames = () =>
    within(gesSelect())
      .getAllByRole("option")
      .map((o) => o.textContent)
      .filter((t) => t !== "— nenhum —");

  it("o seletor de GES só lista os GES da empresa escolhida", () => {
    render(
      <JobRoleForm
        companies={[A, B]}
        gesOptions={GES}
        initialCompanyId={A.id}
        initialGesId="g-a"
      />,
    );
    expect(gesNames()).toEqual(["GES da Alfa"]);
    expect(gesSelect()).toHaveValue("g-a");
  });

  it("trocar a empresa limpa o GES pré-selecionado", () => {
    render(
      <JobRoleForm
        companies={[A, B]}
        gesOptions={GES}
        initialCompanyId={A.id}
        initialGesId="g-a"
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: /^Empresa/ }), {
      target: { value: B.id },
    });
    expect(gesSelect()).toHaveValue("");
    expect(gesNames()).toEqual(["GES da Beta"]);
  });

  it("sem empresa escolhida: nenhum GES para escolher", () => {
    render(<JobRoleForm companies={[A, B]} gesOptions={GES} />);
    expect(gesNames()).toEqual([]);
  });
});
