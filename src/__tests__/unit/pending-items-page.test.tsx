import { render, screen, within } from "@testing-library/react";

import PendingItemsPage from "@/app/(protected)/pending-items/page";
import { requireOfficeStaffPage } from "@/shared/auth/page-guards";
import {
  PENDING_ERROR_REASON,
  PENDING_PROVIDERS,
  toPendingView,
  type PendingProviderKey,
  type PendingProviderView,
  type PendingRead,
} from "@/shared/domains/platform/pending-providers";
import { getPendingOverviewAction } from "@/shared/server/actions/platform/pending-items";

jest.mock("@/shared/auth/page-guards", () => ({ requireOfficeStaffPage: jest.fn() }));
jest.mock("@/shared/server/actions/platform/pending-items", () => ({
  getPendingOverviewAction: jest.fn(),
}));

const action = jest.mocked(getPendingOverviewAction);
const TAB_EMPTY_ORG = "Nenhum prazo vencido ou a vencer no seu acesso.";

const view = (key: PendingProviderKey, read: PendingRead): PendingProviderView =>
  toPendingView(PENDING_PROVIDERS.find((p) => p.key === key)!, read);
const ok = (count: number, overdue = 0): PendingRead => ({
  ok: true,
  value: { count, overdue },
});

async function renderPage(providers: PendingProviderView[], tab?: string) {
  action.mockResolvedValue({ ok: true, data: { providers } });
  render(await PendingItemsPage({ searchParams: Promise.resolve({ tab }) }));
}

describe("Pendências (F8 · P9)", () => {
  beforeEach(() => {
    action.mockReset();
    jest.mocked(requireOfficeStaffPage).mockClear();
  });

  it("um nome só, guard do escritório antes de ler, e sem os contadores falsos", async () => {
    await renderPage([
      view("pgr_reviews_assigned", ok(0)),
      view("pgr_validity", ok(1, 1)),
    ]);
    expect(requireOfficeStaffPage).toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { level: 1, name: "Pendências" }),
    ).toBeInTheDocument();
    for (const fake of [/Concluídas/, /Visão da Equipe/, /No Prazo/i, /Minhas Tarefas/])
      expect(screen.queryByText(fake)).toBeNull();
  });

  it("duas abas reais: 'Minhas' só com o que é meu; 'Da organização' com os prazos", async () => {
    const providers = [
      view("pgr_reviews_assigned", ok(2)),
      view("pgr_validity", ok(3, 1)),
      view("controls_overdue", ok(1, 1)),
    ];
    await renderPage(providers);
    const tabs = screen.getByRole("navigation", { name: "Abas das pendências" });
    expect(within(tabs).getByRole("link", { name: "Minhas (2)" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      within(tabs).getByRole("link", { name: "Da organização (4)" }),
    ).toHaveAttribute("href", "/pending-items?tab=org");
    const mine = screen.getByRole("region", { name: "Minhas" });
    expect(within(mine).getByText("2 PGRs aguardando o seu parecer")).toBeInTheDocument();
    expect(within(mine).queryByText(/PGR vencido/)).toBeNull();
  });

  it("aba 'Da organização' pela URL, com destino de cada provedor", async () => {
    await renderPage(
      [view("pgr_reviews_assigned", ok(1)), view("epi_ca_validity", ok(2, 1))],
      "org",
    );
    const org = screen.getByRole("region", { name: "Da organização" });
    expect(within(org).getByText("1 CA vencido e 1 a vencer")).toBeInTheDocument();
    expect(
      within(org).getByRole("link", { name: "Abrir: CA de EPI vencido ou a vencer" }),
    ).toHaveAttribute("href", "/epi-stock?caStatus=expired");
  });

  it("um provedor com falha não zera a página: cartão de erro com 'Tentar de novo'", async () => {
    await renderPage(
      [
        view("pgr_reviews_assigned", ok(0)),
        view("pgr_validity", { ok: false }),
        view("controls_overdue", ok(2, 2)),
        view("epi_low_stock", ok(0)),
      ],
      "org",
    );
    const org = screen.getByRole("region", { name: "Da organização" });
    expect(within(org).getByText("2 medidas com prazo vencido")).toBeInTheDocument();
    const error = within(org).getByRole("alert");
    expect(within(error).getByText("PGR vencido ou a vencer")).toBeInTheDocument();
    expect(within(error).getByText(PENDING_ERROR_REASON)).toBeInTheDocument();
    expect(within(error).getByRole("link", { name: "Tentar de novo" })).toHaveAttribute(
      "href",
      "/pending-items?tab=org",
    );
    // O total da aba não se apresenta como completo.
    expect(screen.getByRole("link", { name: "Da organização (2+)" })).toBeInTheDocument();
    // O que foi lido e está zerado aparece como "em dia"; o que falhou, não.
    expect(within(org).getByText(/EPI abaixo do estoque mínimo/)).toBeInTheDocument();
    expect(within(org).queryByText(TAB_EMPTY_ORG)).toBeNull();
  });

  it("erro ≠ zero: só erro na aba → '?' e nenhuma frase de 'em dia'", async () => {
    await renderPage(
      [view("pgr_reviews_assigned", ok(0)), view("pgr_validity", { ok: false })],
      "org",
    );
    expect(screen.getByRole("link", { name: "Da organização (?)" })).toBeInTheDocument();
    expect(screen.queryByText(TAB_EMPTY_ORG)).toBeNull();
    expect(screen.queryByText(/Em dia/)).toBeNull();
  });

  it("zero só quando a leitura funcionou", async () => {
    await renderPage([view("pgr_reviews_assigned", ok(0)), view("pgr_validity", ok(0))]);
    // Sem nada em "Minhas", a página abre em "Da organização".
    expect(screen.getByRole("region", { name: "Da organização" })).toBeInTheDocument();
    expect(screen.getByText(TAB_EMPTY_ORG)).toBeInTheDocument();
    expect(screen.getByText(/Em dia \(verificado agora\)/)).toBeInTheDocument();
  });

  it("falha da leitura inteira → erro com 'Tentar novamente', nunca 'nenhuma pendência'", async () => {
    action.mockResolvedValue({
      ok: false,
      error: { code: "UNKNOWN", message: "falha" },
    });
    render(await PendingItemsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Não foi possível carregar as pendências",
    );
    expect(screen.queryByText(TAB_EMPTY_ORG)).toBeNull();
  });
});
