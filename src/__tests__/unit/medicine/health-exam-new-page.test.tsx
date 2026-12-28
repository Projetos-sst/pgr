/**
 * Novo exame vindo da ficha (revisão P3 da §18): com o funcionário da URL, a busca do Combobox
 * volta a ficar restrita à empresa dele (como a lista antiga, filtrada por `companyId`). Um
 * `?companyId=` sem funcionário também restringe; valor que não é UUID é ignorado. Dados fictícios.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import NewHealthExamPage from "@/app/(protected)/health-exams/new/page";
import {
  getEmployeeAction,
  searchEmployeeOptionsAction,
} from "@/shared/server/actions/pgr/employees";
import { getCompanyModuleOverviewAction } from "@/shared/server/actions/platform/company-modules";
import { listMedicoOptionsAction } from "@/shared/server/actions/pgr/medicos";

jest.mock("next/navigation", () => ({
  notFound: jest.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}));
jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn().mockResolvedValue({ role: "owner" }),
}));
jest.mock("@/shared/server/actions/pgr/health-exams", () => ({
  createHealthExamAction: jest.fn(),
  updateHealthExamAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  getEmployeeAction: jest.fn(),
  searchEmployeeOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/pgr/medicos", () => ({
  listMedicoOptionsAction: jest.fn(),
}));
jest.mock("@/shared/server/actions/platform/company-modules", () => ({
  getCompanyModuleOverviewAction: jest.fn(),
}));

const EMPLOYEE = "a1111111-1111-4111-8111-111111111111";
const COMPANY = "c1111111-1111-4111-8111-111111111111";

beforeEach(() => {
  jest.clearAllMocks();
  window.scrollTo = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  jest.mocked(listMedicoOptionsAction).mockResolvedValue({ ok: true, data: [] } as never);
  jest.mocked(searchEmployeeOptionsAction).mockResolvedValue({
    ok: true,
    data: { items: [], hasMore: false },
  } as never);
  jest.mocked(getEmployeeAction).mockResolvedValue({
    ok: true,
    data: { id: EMPLOYEE, fullName: "Pessoa Fictícia", companyId: COMPANY },
  } as never);
  jest.mocked(getCompanyModuleOverviewAction).mockResolvedValue({
    ok: true,
    data: { modules: [{ module: "medicine", enabled: true }] },
  } as never);
});

async function renderPage(sp: { employeeId?: string; companyId?: string }) {
  render(await NewHealthExamPage({ searchParams: Promise.resolve(sp) }));
}

async function typeEmployee(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getByRole("combobox", { name: /Funcionário/ }), text);
}

describe("NewHealthExamPage — busca restrita à empresa do funcionário", () => {
  it("vindo da ficha: pré-seleciona com o nome e busca só na empresa dele", async () => {
    await renderPage({ employeeId: EMPLOYEE });
    expect(screen.getByRole("combobox", { name: /Funcionário/ })).toHaveValue(
      "Pessoa Fictícia",
    );
    await typeEmployee("x");
    await waitFor(() =>
      expect(searchEmployeeOptionsAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ module: "medicine", companyId: COMPANY }),
      ),
    );
  });

  it("?companyId= sem funcionário também restringe", async () => {
    await renderPage({ companyId: COMPANY });
    await typeEmployee("x");
    await waitFor(() =>
      expect(searchEmployeeOptionsAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ module: "medicine", companyId: COMPANY }),
      ),
    );
  });

  it("sem contexto (ou companyId que não é UUID): busca em todas as empresas com Medicina", async () => {
    await renderPage({ companyId: "nao-e-uuid" });
    await typeEmployee("x");
    await waitFor(() =>
      expect(searchEmployeeOptionsAction).toHaveBeenLastCalledWith({
        q: "x",
        module: "medicine",
      }),
    );
  });
});
