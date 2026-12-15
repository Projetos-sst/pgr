/**
 * Vazio "nenhuma empresa com Medicina habilitada" (PLAN §11.1; F8 · P5): só o owner
 * habilita serviços, então só ele recebe o atalho — com uma empresa só, direto aos
 * Serviços dela; com várias ou nenhuma, a Empresas. O collaborator é orientado a pedir
 * ao administrador (e nada é lido para ele).
 */
import { render, screen } from "@testing-library/react";

import { MedicineEmptyState } from "@/app/(protected)/medicine/_components/medicine-empty-state";
import type { CompanyListItem } from "@/shared/domains/pgr/companies";
import { listCompaniesAction } from "@/shared/server/actions/pgr/companies";

jest.mock("@/shared/server/actions/pgr/companies", () => ({
  listCompaniesAction: jest.fn(),
}));

const mockedList = listCompaniesAction as jest.MockedFunction<typeof listCompaniesAction>;

const TITLE = "Nenhuma empresa com Medicina do Trabalho habilitada";
const COMPANY = "c1111111-1111-4111-8111-111111111111";

const company = (id: string, razaoSocial: string) =>
  ({ id, razaoSocial }) as unknown as CompanyListItem;

beforeEach(() => mockedList.mockReset());

describe("MedicineEmptyState", () => {
  it("owner com uma empresa só: atalho direto aos Serviços dela", async () => {
    mockedList.mockResolvedValue({
      ok: true,
      data: { rows: [company(COMPANY, "Casa Fictícia Ltda")], total: 1 },
    });
    render(await MedicineEmptyState({ role: "owner" }));
    expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Abrir os Serviços da empresa" }),
    ).toHaveAttribute("href", `/companies/${COMPANY}/services`);
    expect(screen.getByText(/Serviços de Casa Fictícia Ltda/)).toBeInTheDocument();
    expect(mockedList).toHaveBeenCalledWith({ page: 1, pageSize: 2 });
  });

  it.each([
    ["várias empresas", { ok: true as const, data: { rows: [], total: 3 } }],
    ["nenhuma empresa", { ok: true as const, data: { rows: [], total: 0 } }],
    [
      "falha de leitura",
      { ok: false as const, error: { code: "INTERNAL", message: "Falha." } },
    ],
  ])("owner com %s: atalho para /companies", async (_label, result) => {
    mockedList.mockResolvedValue(result);
    render(await MedicineEmptyState({ role: "owner" }));
    expect(screen.getByRole("link", { name: "Ir para Empresas" })).toHaveAttribute(
      "href",
      "/companies",
    );
    expect(screen.queryByText(/peça ao administrador/i)).toBeNull();
  });

  it("collaborator vê 'peça ao administrador', nenhum link e nada é lido", async () => {
    render(await MedicineEmptyState({ role: "collaborator" }));
    expect(screen.getByRole("heading", { name: TITLE })).toBeInTheDocument();
    expect(screen.getByText(/peça ao administrador/i)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(mockedList).not.toHaveBeenCalled();
  });

  it("papel desconhecido cai no menor privilégio (sem link)", async () => {
    render(await MedicineEmptyState({ role: "client" }));
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(/peça ao administrador/i)).toBeInTheDocument();
  });
});
