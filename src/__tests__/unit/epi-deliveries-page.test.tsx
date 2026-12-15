import { render, screen, within } from "@testing-library/react";

import {
  groupHrefs,
  visibleNav,
  allNavHrefs,
} from "@/app/(protected)/_components/nav-config";
import EpiDeliveriesPage from "@/app/(protected)/epi-deliveries/page";
import type { DeliveryRow } from "@/shared/domains/pgr/epi-deliveries";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import { listDeliveriesAction } from "@/shared/server/actions/pgr/epi-deliveries";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  usePathname: () => "/epi-deliveries",
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/pgr/epi-deliveries", () => ({
  listDeliveriesAction: jest.fn(),
}));

const EMPLOYEE = "a1111111-1111-4111-8111-111111111111";

const row = (overrides: Partial<DeliveryRow> = {}): DeliveryRow => ({
  id: "b1111111-1111-4111-8111-111111111111",
  employeeId: EMPLOYEE,
  employeeName: "Maria Teste",
  deliveryDate: "2026-12-01",
  signatureStatus: "pending",
  signatureLabel: "Pendente",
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
