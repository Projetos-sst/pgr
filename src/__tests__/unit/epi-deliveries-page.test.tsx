import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  groupHrefs,
  visibleNav,
  allNavHrefs,
} from "@/app/(protected)/_components/nav-config";
import EpiDeliveriesPage from "@/app/(protected)/epi-deliveries/page";
import type { DeliveryRow } from "@/shared/domains/pgr/epi-deliveries";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listDeliveriesAction } from "@/shared/server/actions/pgr/epi-deliveries";
import { searchEmployeeOptionsAction } from "@/shared/server/actions/pgr/employees";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: jest.fn() }),
  usePathname: () => "/epi-deliveries",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/epi-deliveries", () => ({
  listDeliveriesAction: jest.fn(),
}));
// F8 · P11 (J5): "Entregar EPI a" busca o funcionário no servidor.
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  searchEmployeeOptionsAction: jest.fn(),
}));

const EMPLOYEE = "a1111111-1111-4111-8111-111111111111";

const row = (overrides: Partial<DeliveryRow> = {}): DeliveryRow => ({
  id: "b1111111-1111-4111-8111-111111111111",
  employeeId: EMPLOYEE,
  employeeName: "Maria Teste",
  deliveryDate: "2026-12-01",
  signatureStatus: "pending",
  signatureLabel: "Pendente",
  lifecycleState: {
    state: "awaiting_signature",
    reason: null,
    label: "Aguardando assinatura",
  },
  itemCount: 2,
  ...overrides,
});

async function renderPage(search?: string) {
  render(await EpiDeliveriesPage({ searchParams: Promise.resolve({ search }) }));
}

describe("Entregas de EPI (F8 · P8, G-23)", () => {
  beforeEach(() => jest.mocked(listDeliveriesAction).mockReset());

  it("passa pelo guard do escritório antes de ler", async () => {
    jest
      .mocked(listDeliveriesAction)
      .mockResolvedValue({ ok: true, data: { rows: [], total: 0 } });

    await renderPage();

    expect(requireOfficeStaffPage).toHaveBeenCalled();
  });

  it("lista a entrega com o estado e leva à ficha do funcionário", async () => {
    jest
      .mocked(listDeliveriesAction)
      .mockResolvedValue({ ok: true, data: { rows: [row()], total: 1 } });

    await renderPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Entregas de EPI" }),
    ).toBeInTheDocument();
    const line = screen.getByText("Maria Teste").closest("tr");
    expect(line).not.toBeNull();
    if (!line) return;
    expect(within(line).getByText("01/12/2026")).toBeInTheDocument();
    expect(
      within(line).getByRole("img", { name: /registro de entrega/ }),
    ).toBeInTheDocument();
    expect(within(line).getByRole("link", { name: "Abrir ficha" })).toHaveAttribute(
      "href",
      `/employees/${EMPLOYEE}`,
    );
  });

  it("falha de leitura não vira lista vazia", async () => {
    jest.mocked(listDeliveriesAction).mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "falha" },
    });

    await renderPage();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as entregas de EPI",
    );
    expect(screen.queryByText(/Nenhuma entrega/)).toBeNull();
  });

  it("vazio explica onde a entrega é feita e leva aos funcionários", async () => {
    jest
      .mocked(listDeliveriesAction)
      .mockResolvedValue({ ok: true, data: { rows: [], total: 0 } });

    await renderPage();

    expect(
      screen.getByText(/A entrega é feita na ficha do funcionário/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Abrir Funcionários" })).toHaveAttribute(
      "href",
      "/employees",
    );
  });
});

describe("Entregar EPI a… (J5, F8 · P11)", () => {
  it("escolher o funcionário abre a ficha dele na seção de entregas", async () => {
    jest
      .mocked(listDeliveriesAction)
      .mockResolvedValue({ ok: true, data: { rows: [], total: 0 } });
    jest.mocked(searchEmployeeOptionsAction).mockResolvedValue({
      ok: true,
      data: {
        items: [{ value: EMPLOYEE, label: "Maria Teste", description: "Matrícula 7" }],
        hasMore: false,
      },
    });
    const user = userEvent.setup();
    await renderPage();

    await user.type(screen.getByRole("combobox", { name: "Entregar EPI a" }), "Mar");
    // A busca vai ao servidor com o texto digitado, depois da pausa (debounce).
    await waitFor(() =>
      expect(searchEmployeeOptionsAction).toHaveBeenLastCalledWith({ q: "Mar" }),
    );
    await user.click(await screen.findByRole("option", { name: /Maria Teste/ }));

    expect(mockPush).toHaveBeenCalledWith(`/employees/${EMPLOYEE}#entregas-epi`);
  });

  it("a busca que falha diz que falhou, nunca 'nenhum funcionário'", async () => {
    jest
      .mocked(listDeliveriesAction)
      .mockResolvedValue({ ok: true, data: { rows: [], total: 0 } });
    jest.mocked(searchEmployeeOptionsAction).mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "x" },
    });
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole("combobox", { name: "Entregar EPI a" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as opções",
    );
    expect(screen.queryByText("Nenhum funcionário cadastrado.")).toBeNull();
  });
});

describe("entradas no menu (F8 · P8, G-23 e G-30)", () => {
  it("Entregas de EPI fica no menu de EPI, ao lado do estoque e das devoluções", () => {
    expect(groupHrefs("Gestão de Segurança")).toEqual(
      expect.arrayContaining(["/epi-stock", "/epi-deliveries", "/epi-returns"]),
    );
  });

  it("a Agenda fica em Módulos, para o escritório, e não para o client", () => {
    expect(groupHrefs("Módulos")).toContain("/schedule");
    expect(allNavHrefs(visibleNav(["safety", "health"], "client"))).not.toContain(
      "/schedule",
    );
  });

  it("a demonstração de assinaturas continua fora do menu", () => {
    expect(allNavHrefs()).not.toContain("/signatures");
  });
});
