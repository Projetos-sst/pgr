/**
 * Resíduo F7 — os três tetos de 100 que cortavam em silêncio, cada um com mais de 100 itens:
 *  - funcionários expostos do GES: lista paginada com o total real e links de página;
 *  - entrega de EPI: estoque paginado com total, "Carregar mais" e seleção preservada;
 *  - GES do PGR: busca no servidor restrita à empresa do PGR (P11), sem a lista de 100.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const mockListEmployees = jest.fn();
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  listEmployeesAction: (input: unknown) => mockListEmployees(input),
}));
const mockListStock = jest.fn();
jest.mock("@/shared/server/actions/pgr/epi-stock", () => ({
  listEpiStockAction: (input: unknown) => mockListStock(input),
}));
const mockCreateDelivery = jest.fn();
jest.mock("@/shared/server/actions/pgr/epi-deliveries", () => ({
  createDeliveryAction: (input: unknown) => mockCreateDelivery(input),
}));
const mockSearchGes = jest.fn();
jest.mock("@/shared/server/actions/pgr/ges", () => ({
  searchGesOptionsAction: (input: unknown) => mockSearchGes(input),
}));
const mockAddGes = jest.fn();
jest.mock("@/shared/server/actions/pgr/pgr-ges", () => ({
  addGesToPgrAction: (...args: unknown[]) => mockAddGes(...args),
  removeGesFromPgrAction: jest.fn(),
}));

import { ExposedEmployeesSection } from "@/app/(protected)/ges/[id]/_components/exposed-employees-section";
import { DeliverEpi } from "@/app/(protected)/employees/[id]/_components/deliver-epi";
import { PgrGesTab } from "@/app/(protected)/pgr/[id]/_components/pgr-ges-tab";

const pad = (n: number) => String(n).padStart(3, "0");
const N = 130;

/** Paginação do servidor: fatia por `page`/`pageSize`, com o total real. */
function paged<T>(
  all: T[],
  { page = 1, pageSize = 20 }: { page?: number; pageSize?: number },
) {
  const start = (page - 1) * pageSize;
  return {
    ok: true,
    data: { rows: all.slice(start, start + pageSize), total: all.length },
  };
}

const EMPLOYEES = Array.from({ length: N }, (_, i) => ({
  id: `e${i + 1}`,
  fullName: `Exposto ${pad(i + 1)}`,
}));

describe(`Funcionários expostos do GES — ${N} vinculados`, () => {
  beforeEach(() => {
    mockListEmployees
      .mockReset()
      .mockImplementation((input) => Promise.resolve(paged(EMPLOYEES, input)));
  });

  it("primeira página: 20 itens, total real e link para a próxima (antes: 100 e o resto sumia)", async () => {
    render(
      await ExposedEmployeesSection({
        gesId: "g1",
        retryHref: "/ges/g1/edit",
        params: { onboarding: "1" },
      }),
    );
    expect(mockListEmployees).toHaveBeenCalledWith({
      gesId: "g1",
      page: 1,
      pageSize: 20,
    });
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
    expect(screen.getByRole("navigation")).toHaveTextContent(
      /Mostrando 1 a 20 de 130 registros/,
    );
    expect(screen.getByRole("link", { name: "2" })).toHaveAttribute(
      "href",
      "/ges/g1/edit?onboarding=1&page=2",
    );
  });

  it("última página: os 10 restantes, inclusive o 130º", async () => {
    render(
      await ExposedEmployeesSection({
        gesId: "g1",
        retryHref: "/ges/g1/edit",
        page: 7,
      }),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText(`Exposto ${pad(N)}`)).toBeInTheDocument();
    expect(screen.getByRole("navigation")).toHaveTextContent(
      /Mostrando 121 a 130 de 130/,
    );
  });

  it("página além da última: diz quantos existem, não 'nenhum funcionário'", async () => {
    render(
      await ExposedEmployeesSection({ gesId: "g1", retryHref: "/ges/g1/edit", page: 99 }),
    );
    expect(
      screen.getByText(/o GES tem 130 funcionário\(s\) vinculado\(s\)/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nenhum funcionário vinculado/)).toBeNull();
  });
});

const STOCK = Array.from({ length: N }, (_, i) => ({
  id: `s${i + 1}`,
  ca: null,
  name: `Luva ${pad(i + 1)}`,
  size: null,
  unitOfMeasure: null,
  currentBalance: 5,
}));

async function flush() {
  await act(async () => {});
}

describe(`Entrega de EPI — ${N} itens com saldo`, () => {
  beforeEach(() => {
    mockListStock
      .mockReset()
      .mockImplementation((input) => Promise.resolve(paged(STOCK, input)));
    mockCreateDelivery.mockReset().mockResolvedValue({ ok: true, data: {} });
  });

  it("mostra o total, carrega mais até o 130º e entrega itens de páginas diferentes", async () => {
    render(<DeliverEpi employeeId="emp1" />);
    fireEvent.click(screen.getByRole("button", { name: "Entregar EPI" }));
    await flush();
    expect(mockListStock).toHaveBeenLastCalledWith({
      withBalanceOnly: true,
      search: undefined,
      page: 1,
      pageSize: 20,
    });
    expect(
      screen.getByText(/Mostrando 20 de 130 item\(ns\) com saldo/),
    ).toBeInTheDocument();

    // Marca um item da primeira página; ele continua marcado ao carregar as seguintes.
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar Luva 001" }));
    for (let page = 2; page <= 7; page += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
      await flush();
    }
    expect(
      screen.getByText(/Mostrando 130 de 130 item\(ns\) com saldo · 1 selecionado/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: `Selecionar Luva ${pad(N)}` }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar entrega" }));
    await flush();
    expect(mockCreateDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: "emp1",
        items: [
          { stockId: "s1", quantity: "1" },
          { stockId: `s${N}`, quantity: "1" },
        ],
      }),
    );
  });

  it("falha na leitura: alerta, não 'nenhum item com saldo'", async () => {
    mockListStock.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "x" },
    });
    render(<DeliverEpi employeeId="emp1" />);
    fireEvent.click(screen.getByRole("button", { name: "Entregar EPI" }));
    await flush();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Não foi possível carregar o estoque/,
    );
    expect(screen.queryByText(/Nenhum item de estoque/)).toBeNull();
  });
});

const GES = Array.from({ length: N }, (_, i) => ({
  value: `g${i + 1}`,
  label: `Setor ${pad(i + 1)}`,
}));

describe(`GES do PGR — empresa com ${N} GES`, () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSearchGes.mockReset().mockImplementation(({ q = "" }: { q?: string }) => {
      const hits = GES.filter((g) => g.label.includes(q));
      return Promise.resolve({
        ok: true,
        data: { items: hits.slice(0, 20), hasMore: hits.length > 20 },
      });
    });
    mockAddGes.mockReset().mockResolvedValue({ ok: true, data: {} });
  });
  afterEach(() => jest.useRealTimers());

  it("busca na empresa do PGR, acha o 125º GES e o vincula", async () => {
    render(<PgrGesTab pgrId="p1" companyId="c1" links={[]} />);
    const input = screen.getByRole("combobox", { name: /Selecione o GES/ });

    fireEvent.click(input);
    await act(async () => {
      jest.advanceTimersByTime(0);
    });
    await flush();
    expect(mockSearchGes).toHaveBeenLastCalledWith({
      q: "",
      companyId: "c1",
      purpose: "pgr",
    });
    expect(
      screen.getByText(/Mostrando os 20 primeiros. Digite para refinar/),
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: `Setor ${pad(125)}` } });
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    await flush();
    expect(mockSearchGes).toHaveBeenLastCalledWith({
      q: `Setor ${pad(125)}`,
      companyId: "c1",
      purpose: "pgr",
    });
    const listbox = screen.getByRole("listbox");
    fireEvent.click(within(listbox).getByRole("option", { name: /Setor 125/ }));

    fireEvent.click(screen.getByRole("button", { name: /Vincular GES/ }));
    await flush();
    expect(mockAddGes).toHaveBeenCalledWith("p1", { gesId: "g125" });
  });
});
