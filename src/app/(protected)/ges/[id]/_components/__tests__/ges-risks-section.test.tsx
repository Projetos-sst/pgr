jest.mock("@/shared/server/actions/pgr/ges", () => ({
  listGesRisksAction: jest.fn(),
}));
jest.mock("@/app/(protected)/risks/_components/delete-risk", () => ({
  DeleteRisk: ({ id }: { id: string }) => <button type="button">Excluir {id}</button>,
}));

import { render, screen, within } from "@testing-library/react";

import type { GesRiskItem } from "@/shared/domains/pgr/ges-risks";
import { listGesRisksAction } from "@/shared/server/actions/pgr/ges";

import { GesRisksSection } from "../ges-risks-section";

const GES_ID = "33333333-3333-4333-8333-333333333333";
const RETURN_TO = encodeURIComponent(`/ges/${GES_ID}/edit?riskPage=1#riscos`);

const mockedList = jest.mocked(listGesRisksAction);

function risk(overrides: Partial<GesRiskItem>): GesRiskItem {
  return {
    id: "r1",
    agentType: "physical",
    hazard: "Ruído",
    description: "Ruído contínuo do compressor",
    riskLevel: null,
    result: null,
    coverage: "not_assessed",
    ...overrides,
  };
}

function page(rows: GesRiskItem[], total = rows.length) {
  return { ok: true as const, data: { rows, total } };
}

async function renderSection(
  props: { page?: number; onboarding?: boolean; returnTo?: string } = {},
) {
  render(
    await GesRisksSection({
      gesId: GES_ID,
      page: props.page ?? 1,
      onboarding: props.onboarding,
      returnTo: props.returnTo,
    }),
  );
}

beforeEach(() => {
  mockedList.mockReset();
});

describe("GesRisksSection — itens por cobertura", () => {
  const CASES = [
    {
      coverage: "not_assessed" as const,
      badge: "Não avaliado",
      action: "Avaliar",
      path: "/assessments/new",
      result: null,
    },
    {
      coverage: "no_measure" as const,
      badge: "Sem medida",
      action: "Cadastrar medida",
      path: "/control-measures/new",
      result: "moderate" as const,
    },
    {
      coverage: "incomplete" as const,
      badge: "Incompleto",
      action: "Completar medidas",
      path: "/control-measures",
      result: "substantial" as const,
    },
  ];

  it.each(CASES)(
    "$coverage: mostra o rótulo, o próximo passo com returnTo, o detalhe e a edição",
    async ({ coverage, badge, action, path, result }) => {
      mockedList.mockResolvedValue(
        page([risk({ id: "r9", coverage, result, riskLevel: result ? 6 : null })]),
      );
      await renderSection();

      const row = screen.getByRole("listitem");
      expect(within(row).getByText(badge)).toBeInTheDocument();
      expect(within(row).getByRole("link", { name: `${action}: Ruído` })).toHaveAttribute(
        "href",
        `/risks/r9${path}?returnTo=${RETURN_TO}`,
      );
      expect(within(row).getByRole("link", { name: "Ruído" })).toHaveAttribute(
        "href",
        `/risks/r9?returnTo=${RETURN_TO}`,
      );
      expect(within(row).getByRole("link", { name: "Editar: Ruído" })).toHaveAttribute(
        "href",
        `/risks/r9/edit?returnTo=${RETURN_TO}`,
      );
      expect(within(row).getByRole("button", { name: "Excluir r9" })).toBeInTheDocument();
    },
  );

  it("coberto: sem próximo passo, com o detalhe e a edição", async () => {
    mockedList.mockResolvedValue(
      page([risk({ id: "r9", coverage: "covered", result: "tolerable", riskLevel: 4 })]),
    );
    await renderSection();

    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Coberto")).toBeInTheDocument();
    expect(within(row).getAllByRole("link")).toHaveLength(2);
    expect(within(row).getByRole("link", { name: "Ruído" })).toHaveAttribute(
      "href",
      `/risks/r9?returnTo=${RETURN_TO}`,
    );
  });

  it("os links do risco voltam à página atual da lista, com a trilha", async () => {
    mockedList.mockResolvedValue(page([risk({ id: "r9" })], 45));
    await renderSection({ page: 2, onboarding: true });

    const back = encodeURIComponent(`/ges/${GES_ID}/edit?riskPage=2&onboarding=1#riscos`);
    expect(screen.getByRole("link", { name: "Avaliar: Ruído" })).toHaveAttribute(
      "href",
      `/risks/r9/assessments/new?returnTo=${back}`,
    );
  });

  it("vindo do PGR, os links do risco e a paginação mantêm a volta ao PGR", async () => {
    mockedList.mockResolvedValue(page([risk({ id: "r9" })], 45));
    const pgr = "/pgr/44444444-4444-4444-8444-444444444444?tab=ges";
    await renderSection({ page: 2, returnTo: pgr });

    const list = `/ges/${GES_ID}/edit?riskPage=2&returnTo=${encodeURIComponent(pgr)}#riscos`;
    expect(screen.getByRole("link", { name: "Avaliar: Ruído" })).toHaveAttribute(
      "href",
      `/risks/r9/assessments/new?returnTo=${encodeURIComponent(list)}`,
    );
    expect(screen.getByRole("link", { name: "Próxima" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?riskPage=3&returnTo=${encodeURIComponent(pgr)}#riscos`,
    );
  });

  it("mostra a classificação só quando há avaliação, e a orientação da cobertura", async () => {
    mockedList.mockResolvedValue(
      page([
        risk({ id: "a", hazard: "Calor", coverage: "not_assessed" }),
        risk({
          id: "b",
          hazard: "Poeira",
          agentType: "chemical",
          result: "intolerable",
          riskLevel: 20,
          coverage: "no_measure",
        }),
      ]),
    );
    await renderSection();

    const [first, second] = screen.getAllByRole("listitem");
    expect(within(first).queryByText("Intolerável")).toBeNull();
    expect(
      within(first).getByText(/Avalie o risco para definir o nível/),
    ).toBeInTheDocument();
    expect(within(second).getByText("Intolerável")).toBeInTheDocument();
    expect(within(second).getByText("Químico")).toBeInTheDocument();
  });

  it("sem perigo, usa a descrição como destaque", async () => {
    mockedList.mockResolvedValue(
      page([risk({ hazard: null, description: "Piso irregular" })]),
    );
    await renderSection();

    expect(screen.getAllByText("Piso irregular")).toHaveLength(1);
    expect(
      screen.getByRole("link", { name: "Avaliar: Piso irregular" }),
    ).toBeInTheDocument();
  });

  it("título e contagem total", async () => {
    mockedList.mockResolvedValue(page([risk({})], 1));
    await renderSection();

    expect(screen.getByRole("heading", { name: "Riscos deste GES" })).toBeInTheDocument();
    expect(screen.getByText("1 risco")).toBeInTheDocument();
    expect(document.getElementById("riscos")).toBeInTheDocument();
  });
});

describe("GesRisksSection — vazio e erro", () => {
  it("vazio: uma única ação leva à seção de IA na própria página", async () => {
    mockedList.mockResolvedValue(page([], 0));
    await renderSection();

    expect(screen.getByText("Riscos deste GES ainda vazios")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Os riscos salvos aparecem aqui. Marque acima o que você observou e preencha com a IA, ou adicione um à mão.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("0 riscos")).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Preencher com IA pgr-e" })).toHaveAttribute(
      "href",
      "#riscos-ia",
    );
    expect(screen.queryByRole("link", { name: "Adicionar risco" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Cadastrar risco" })).toBeNull();
  });

  it("falha de leitura nunca vira 'nenhum risco'", async () => {
    mockedList.mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "falhou" },
    });
    await renderSection();

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Não foi possível carregar os riscos deste GES/,
    );
    expect(screen.queryByText("Riscos deste GES ainda vazios")).toBeNull();
    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?riskPage=1#riscos`,
    );
  });

  it("a tentativa de novo preserva a página e o onboarding", async () => {
    mockedList.mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "falhou" },
    });
    await renderSection({ page: 3, onboarding: true });

    expect(screen.getByRole("link", { name: "Tentar novamente" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?riskPage=3&onboarding=1#riscos`,
    );
  });

  it("FORBIDDEN mostra a mensagem do erro", async () => {
    mockedList.mockResolvedValue({
      ok: false,
      error: { code: "FORBIDDEN", message: "Serviço não habilitado para esta empresa." },
    });
    await renderSection();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Serviço não habilitado para esta empresa.",
    );
    expect(screen.queryByText("Riscos deste GES ainda vazios")).toBeNull();
  });
});

describe("GesRisksSection — paginação", () => {
  const twenty = (prefix: string) =>
    Array.from({ length: 20 }, (_, index) =>
      risk({ id: `${prefix}${index}`, hazard: `Perigo ${prefix}${index}` }),
    );

  it("45 riscos: 3 páginas, com Anterior e Próxima preservando onboarding", async () => {
    mockedList.mockResolvedValue(page(twenty("p"), 45));
    await renderSection({ page: 2, onboarding: true });

    expect(mockedList).toHaveBeenCalledTimes(1);
    expect(mockedList).toHaveBeenCalledWith(GES_ID, { page: 2, pageSize: 20 });
    expect(screen.getByText("Página 2 de 3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Anterior" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?riskPage=1&onboarding=1#riscos`,
    );
    expect(screen.getByRole("link", { name: "Próxima" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?riskPage=3&onboarding=1#riscos`,
    );
  });

  it("sem onboarding os links não o carregam; a primeira página não tem Anterior", async () => {
    mockedList.mockResolvedValue(page(twenty("p"), 45));
    await renderSection();

    expect(screen.queryByRole("link", { name: "Anterior" })).toBeNull();
    expect(screen.getByRole("link", { name: "Próxima" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?riskPage=2#riscos`,
    );
  });

  it("uma página só não mostra a navegação", async () => {
    mockedList.mockResolvedValue(page(twenty("p"), 20));
    await renderSection();

    expect(screen.queryByText(/Página \d+ de \d+/)).toBeNull();
  });

  it("página além do fim cai na última página existente", async () => {
    mockedList
      .mockResolvedValueOnce(page([], 45))
      .mockResolvedValueOnce(page([risk({ id: "z1", hazard: "Último" })], 45));
    await renderSection({ page: 9 });

    expect(mockedList).toHaveBeenNthCalledWith(1, GES_ID, { page: 9, pageSize: 20 });
    expect(mockedList).toHaveBeenNthCalledWith(2, GES_ID, { page: 3, pageSize: 20 });
    expect(screen.getByText("Página 3 de 3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Anterior" })).toHaveAttribute(
      "href",
      `/ges/${GES_ID}/edit?riskPage=2#riscos`,
    );
    expect(screen.queryByRole("link", { name: "Próxima" })).toBeNull();
    expect(screen.queryByText("Riscos deste GES ainda vazios")).toBeNull();
  });

  it("falha na segunda leitura vira erro, não vazio", async () => {
    mockedList.mockResolvedValueOnce(page([], 45)).mockResolvedValueOnce({
      ok: false,
      error: { code: "UNKNOWN", message: "falhou" },
    });
    await renderSection({ page: 9 });

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Não foi possível carregar os riscos deste GES/,
    );
    expect(screen.queryByText("Riscos deste GES ainda vazios")).toBeNull();
  });
});
