/**
 * F8 · P10, revisão (P2-4): "Nova Empresa" (toolbar e vazio) só aparece para quem pode
 * criar. O colaborador com escopo restrito não cria empresa — a policy restritiva
 * `companies_actor_scope` barra o INSERT de uma empresa fora do escopo dele. O critério
 * é o mesmo `isScopeRestricted` da Trilha (P2/P4); o owner nunca consulta escopo.
 */
// Primeiro import: as fábricas de `jest.mock` abaixo usam `mockActionModule`.
import { actionMock, mockActionModule, resetActionMocks } from "./_helpers/action-mocks";
import { render, screen } from "@testing-library/react";

import CompaniesPage from "@/app/(protected)/companies/page";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/companies",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/companies", () => mockActionModule());
jest.mock("@/shared/server/actions/platform/access-scopes", () => mockActionModule());

const SCOPES = "@/shared/server/actions/platform/access-scopes";
const session = (role: string) =>
  jest
    .mocked(requireOfficeStaffPage)
    .mockResolvedValue({ userId: "user_a", tenantId: "org_a", plan: "pro", role });

beforeEach(() => {
  resetActionMocks();
  actionMock(
    "@/shared/server/actions/pgr/companies",
    "listCompaniesAction",
  ).mockResolvedValue({ ok: true, data: { rows: [], total: 0 } });
});

const createLinks = () =>
  screen
    .queryAllByRole("link", { name: "Nova Empresa" })
    .filter((link) => link.getAttribute("href") === "/companies/new");

describe("Empresas — 'Nova Empresa' só para quem pode criar", () => {
  it("owner: toolbar e vazio, sem consultar escopo", async () => {
    session("owner");
    render(await CompaniesPage({ searchParams: Promise.resolve({}) }));
    expect(createLinks()).toHaveLength(2);
    expect(actionMock(SCOPES, "listAccessScopesAction")).not.toHaveBeenCalled();
  });

  it("colaborador sem escopo (acesso ao escritório todo): aparece", async () => {
    session("collaborator");
    actionMock(SCOPES, "listAccessScopesAction").mockResolvedValue({
      ok: true,
      data: [],
    });
    render(await CompaniesPage({ searchParams: Promise.resolve({}) }));
    expect(createLinks()).toHaveLength(2);
    expect(actionMock(SCOPES, "listAccessScopesAction")).toHaveBeenCalledWith("user_a");
  });

  it("colaborador com escopo restrito: nem toolbar nem vazio", async () => {
    session("collaborator");
    actionMock(SCOPES, "listAccessScopesAction").mockResolvedValue({
      ok: true,
      data: [{ id: "s1", companyId: "c1", area: "pgr" }],
    });
    render(await CompaniesPage({ searchParams: Promise.resolve({}) }));
    expect(createLinks()).toHaveLength(0);
    // §10: sem o CTA, o vazio não sugere que a pessoa consegue cadastrar.
    expect(
      screen.getByText(
        "Nenhuma empresa cadastrada. O cadastro de empresas é feito por quem tem acesso a todo o escritório.",
      ),
    ).toBeTruthy();
  });

  it("colaborador, leitura do escopo falhou: esconde (na dúvida, não oferece)", async () => {
    session("collaborator");
    render(await CompaniesPage({ searchParams: Promise.resolve({}) }));
    expect(createLinks()).toHaveLength(0);
  });
});
