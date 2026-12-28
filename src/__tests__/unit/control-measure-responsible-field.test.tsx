/**
 * Resíduo F7 — "Responsável pela ação" da medida de controle: antes, as sugestões eram os 100
 * primeiros funcionários (o 101º nunca aparecia, sem aviso). Agora vêm da busca no servidor (P11).
 * Escritório fictício com 150 funcionários: o 150º é sugerido ao digitar; com mais resultados que
 * a página da busca, o campo avisa para refinar; falha não vira "nenhum funcionário".
 */
import { act, fireEvent, render, screen } from "@testing-library/react";

const mockSearch = jest.fn();
jest.mock("@/shared/server/actions/pgr/employees", () => ({
  searchEmployeeOptionsAction: (input: { q?: string }) => mockSearch(input),
}));

import { ResponsibleField } from "@/app/(protected)/risks/[id]/control-measures/_components/responsible-field";

const EMPLOYEES = Array.from({ length: 150 }, (_, i) => ({
  value: `e${i + 1}`,
  label: `Funcionário ${String(i + 1).padStart(3, "0")}`,
}));

/** A busca do servidor: filtra por nome, devolve no máximo 20 + `hasMore`. */
function serverSearch({ q = "" }: { q?: string; companyId?: string }) {
  const hits = EMPLOYEES.filter((e) => e.label.includes(q));
  return Promise.resolve({
    ok: true,
    data: { items: hits.slice(0, 20), hasMore: hits.length > 20 },
  });
}

async function typeAndWait(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } });
  await act(async () => {
    jest.advanceTimersByTime(300);
  });
  await act(async () => {});
}

const suggestions = () =>
  Array.from(
    screen.getByTestId("responsible-suggestions").querySelectorAll("option"),
  ).map((o) => o.getAttribute("value"));

describe("ResponsibleField — sugestões por busca no servidor", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockSearch.mockReset().mockImplementation(serverSearch);
  });
  afterEach(() => jest.useRealTimers());

  it("com 150 funcionários, o 150º é sugerido ao buscar (antes: só os 100 primeiros)", async () => {
    render(<ResponsibleField defaultValue="" required={false} companyId="c1" />);
    const input = screen.getByRole("combobox");
    await typeAndWait(input, "Funcionário 150");
    expect(mockSearch).toHaveBeenLastCalledWith({
      q: "Funcionário 150",
      companyId: "c1",
    });
    expect(suggestions()).toEqual(["Funcionário 150"]);
  });

  it("mais resultados que a página da busca → avisa para refinar (nunca corta em silêncio)", async () => {
    render(<ResponsibleField defaultValue="" required={false} companyId="c1" />);
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await act(async () => {});
    expect(suggestions()).toHaveLength(20);
    expect(screen.getByRole("status").textContent).toMatch(/Há mais funcionários/);
  });

  it("falha na busca aparece como falha, e o texto livre continua valendo", async () => {
    mockSearch.mockResolvedValue({
      ok: false,
      error: { code: "INTERNAL", message: "x" },
    });
    render(
      <ResponsibleField defaultValue="Equipe terceirizada" required companyId="c1" />,
    );
    const input = screen.getByRole("combobox") as HTMLInputElement;
    await typeAndWait(input, "Equipe");
    expect(screen.getByRole("status").textContent).toMatch(/Não foi possível buscar/);
    expect(input.name).toBe("actionResponsible");
  });

  it("sem a empresa do risco: nenhuma busca, o campo segue como texto livre", async () => {
    render(<ResponsibleField defaultValue="" required={false} companyId={null} />);
    const input = screen.getByRole("combobox");
    await typeAndWait(input, "Funcionário");
    expect(mockSearch).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(
      /Sugestões de funcionário indisponíveis/,
    );
  });
});
