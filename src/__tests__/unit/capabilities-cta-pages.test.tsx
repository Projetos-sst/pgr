/**
 * §10 — CTAs de criação pelas capacidades efetivas da sessão. O servidor continua sendo a
 * autoridade (RLS + `requireOfficeStaff`); aqui só se o botão aparece e se o vazio diz a
 * verdade. Colaborador sem a área não vê "Novo PGR"; falha na leitura do escopo bloqueia; o
 * owner não consulta escopo; vários CTAs da mesma tela fazem uma leitura só. Fictício.
 */
// Primeiro import: as fábricas de `jest.mock` abaixo usam `mockActionModule`.
import { actionMock, mockActionModule, resetActionMocks } from "./_helpers/action-mocks";
import { render, screen } from "@testing-library/react";

import EpiStockPage from "@/app/(protected)/epi-stock/page";
import IncidentsPage from "@/app/(protected)/incidents/page";
import PgrPage from "@/app/(protected)/pgr/page";
import NewVehicularInspectionPage from "@/app/(protected)/vehicular-inspections/new/page";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn(), replace: jest.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/platform/access-scopes", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/pgr", () => mockActionModule());
jest.mock("@/shared/server/actions/platform/team", () => mockActionModule());
jest.mock("@/shared/server/actions/safety/accidents", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/epi-stock", () => mockActionModule());
jest.mock("@/shared/server/actions/pgr/categories", () => mockActionModule());
jest.mock("@/shared/server/actions/inspections/vehicular-inspections", () =>
  mockActionModule(),
);

const SCOPES = "@/shared/server/actions/platform/access-scopes";
const PAGED_EMPTY = { ok: true, data: { rows: [], total: 0 } } as const;
const scopeReads = () => actionMock(SCOPES, "listAccessScopesAction");

const session = (role: "owner" | "collaborator") =>
  jest
    .mocked(requireOfficeStaffPage)
    .mockResolvedValue({ userId: "user_a", tenantId: "org_a", plan: "pro", role });

const scopes = (...areas: ("safety" | "health")[]) =>
  scopeReads().mockResolvedValue({
    ok: true,
    data: areas.map((area, i) => ({ id: `s${i}`, companyId: "c1", area })),
  });

const linksTo = (href: string) =>
  screen.queryAllByRole("link").filter((link) => link.getAttribute("href") === href);

beforeEach(() => {
  resetActionMocks();
  for (const [module, fn] of [
    ["@/shared/server/actions/pgr/pgr", "listPgrAction"],
    ["@/shared/server/actions/platform/team", "listTeamMembers"],
    ["@/shared/server/actions/safety/accidents", "listAccidentsAction"],
    ["@/shared/server/actions/pgr/epi-stock", "listEpiStockAction"],
    ["@/shared/server/actions/pgr/categories", "listCategoriesAction"],
  ] as const) {
    actionMock(module, fn).mockResolvedValue(PAGED_EMPTY);
  }
});

const renderPgr = async () =>
  render(await PgrPage({ searchParams: Promise.resolve({}) }));

describe("PGR (Segurança do Trabalho)", () => {
  it("owner: 'Novo' e 'Novo PGR', sem consultar escopo", async () => {
    session("owner");
    await renderPgr();
    expect(linksTo("/pgr/new")).toHaveLength(2);
    expect(scopeReads()).not.toHaveBeenCalled();
  });

  it("colaborador só com health: nenhum CTA e o vazio diz quem cadastra", async () => {
    session("collaborator");
    scopes("health");
    await renderPgr();
    expect(linksTo("/pgr/new")).toHaveLength(0);
    expect(
      screen.getByText(
        "Nenhum PGR cadastrado ainda. O cadastro é feito por quem tem acesso à Segurança do Trabalho.",
      ),
    ).toBeTruthy();
    expect(scopeReads()).toHaveBeenCalledTimes(1);
  });

  it("colaborador com safety: CTAs aparecem", async () => {
    session("collaborator");
    scopes("safety");
    await renderPgr();
    expect(linksTo("/pgr/new")).toHaveLength(2);
  });

  it("colaborador sem escopo (escritório todo): CTAs aparecem", async () => {
    session("collaborator");
    scopes();
    await renderPgr();
    expect(linksTo("/pgr/new")).toHaveLength(2);
  });

  it("leitura do escopo falhou: CTAs bloqueados (nunca libera por padrão)", async () => {
    session("collaborator");
    await renderPgr();
    expect(linksTo("/pgr/new")).toHaveLength(0);
    expect(screen.getByText(/O cadastro é feito por quem tem acesso/)).toBeTruthy();
  });
});

describe("Incidentes (nas duas áreas do menu)", () => {
  it.each([
    ["health", 2],
    ["safety", 2],
  ] as const)("colaborador com %s: CTAs aparecem", async (area, count) => {
    session("collaborator");
    scopes(area);
    render(await IncidentsPage({ searchParams: Promise.resolve({}) }));
    expect(linksTo("/incidents/new")).toHaveLength(count);
  });

  it("leitura falhou: sem CTA", async () => {
    session("collaborator");
    render(await IncidentsPage({ searchParams: Promise.resolve({}) }));
    expect(linksTo("/incidents/new")).toHaveLength(0);
  });
});

describe("Estoque de EPI — três CTAs, uma leitura", () => {
  const renderStock = async () =>
    render(await EpiStockPage({ searchParams: Promise.resolve({}) }));

  it("owner: os três CTAs, 0 leituras de escopo", async () => {
    session("owner");
    await renderStock();
    expect(linksTo("/epi-stock/new")).toHaveLength(3);
    expect(scopeReads()).not.toHaveBeenCalled();
  });

  it("colaborador só com health: nenhum dos três, 1 leitura", async () => {
    session("collaborator");
    scopes("health");
    await renderStock();
    expect(linksTo("/epi-stock/new")).toHaveLength(0);
    expect(scopeReads()).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Nenhum item no estoque\. O cadastro é feito/)).toBeTruthy();
  });
});

describe("Nova inspeção veicular — veículo (escritório) e plano (Segurança)", () => {
  const options = (vehicles: unknown[], plans: unknown[]) =>
    actionMock(
      "@/shared/server/actions/inspections/vehicular-inspections",
      "getVehicularHeaderOptionsAction",
    ).mockResolvedValue({ ok: true, data: { vehicles, plans } });

  it("sem plano, colaborador só com health: sem 'Cadastrar plano', com o motivo", async () => {
    session("collaborator");
    scopes("health");
    options([{ id: "v1", label: "ABC-1234" }], []);
    render(await NewVehicularInspectionPage());
    expect(linksTo("/inspection-plans/new")).toHaveLength(0);
    expect(
      screen.getByText(
        "É preciso um plano de inspeção do tipo veicular. O cadastro é feito por quem tem acesso à Segurança do Trabalho.",
      ),
    ).toBeTruthy();
    expect(scopeReads()).toHaveBeenCalledTimes(1);
  });

  it("sem veículo: 'Cadastrar veículo' é do escritório (independe do escopo)", async () => {
    session("collaborator");
    scopes("health");
    options([], []);
    render(await NewVehicularInspectionPage());
    expect(linksTo("/vehicles/new")).toHaveLength(1);
  });
});
