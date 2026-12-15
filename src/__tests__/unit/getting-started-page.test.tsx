/**
 * F8 · P1 (U-09): a Trilha de Sucesso não esconde falha de leitura atrás de "0 de 0"
 * nem de "Tudo pronto"; o botão diz o que faz ("Abrir formulário") e os opcionais
 * continuam a numeração dos essenciais. Dados fictícios.
 *
 * Códigos de erro: só os que a action devolve de fato (`VALIDATION`, ou `FORBIDDEN` vindo
 * de GRANT/RLS para quem já passou pelo guard de staff). Uma falha não mapeada é relançada
 * pelo `officeAction` e cai no `error.tsx`, então não chega a esta página.
 */
import { render, screen, within } from "@testing-library/react";

import GettingStartedPage from "@/app/(protected)/getting-started/page";
import {
  deriveOnboardingProgress,
  type OnboardingCounts,
} from "@/shared/domains/platform/onboarding";
import { getOnboardingProgressAction } from "@/shared/server/actions/platform/onboarding";

jest.mock("@/shared/auth/page-guards", () => ({
  requireOfficeStaffPage: jest.fn(),
}));
jest.mock("@/shared/tenant/switcher", () => ({
  getTenantSwitcher: jest.fn().mockResolvedValue({
    options: [{ id: "org_a", name: "Escritório Fictício", isActive: true }],
  }),
}));
jest.mock("@/shared/server/actions/platform/onboarding", () => ({
  getOnboardingProgressAction: jest.fn(),
}));

const mockedProgress = getOnboardingProgressAction as jest.MockedFunction<
  typeof getOnboardingProgressAction
>;

function counts(overrides: Partial<OnboardingCounts> = {}): OnboardingCounts {
  return {
    companies: 0,
    employees: 0,
    workUnits: 0,
    ges: 0,
    risks: 0,
    pgrs: 0,
    epiCatalogItems: 0,
    serviceOrders: 0,
    ...overrides,
  };
}

async function renderPage() {
  render(await GettingStartedPage());
}

describe("/getting-started", () => {
  beforeEach(() => mockedProgress.mockReset());

  it.each(["VALIDATION", "FORBIDDEN"])(
    "falha de leitura (%s) → alerta com Tentar novamente, nunca '0 de 0' nem 'Tudo pronto'",
    async (code) => {
      mockedProgress.mockResolvedValue({
        ok: false,
        error: { code, message: "falha" },
      });
      await renderPage();

      const alert = screen.getByRole("alert");
      expect(
        within(alert).getByText(/Não foi possível carregar a Trilha/),
      ).toBeInTheDocument();
      expect(
        within(alert).getByRole("link", { name: "Tentar novamente" }),
      ).toHaveAttribute("href", "/getting-started");
      expect(screen.queryByText(/passos concluídos/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Tudo pronto/)).not.toBeInTheDocument();
      expect(screen.queryByText("Essenciais")).not.toBeInTheDocument();
      expect(
        within(screen.getByRole("alert")).getByText(new RegExp(code)),
      ).toBeInTheDocument();
    },
  );

  it("organização vazia → progresso real, sem alerta, botão 'Abrir formulário'", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: deriveOnboardingProgress(counts()),
    });
    await renderPage();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("0 de 5 passos concluídos")).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Abrir formulário: Cadastrar a primeira empresa",
      }),
    ).toHaveAttribute("href", "/companies/new?onboarding=1");
    expect(screen.queryByText(/Iniciar Guia/)).not.toBeInTheDocument();
  });

  it("opcionais continuam a numeração dos essenciais (6 e 7, não 1 e 2)", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: deriveOnboardingProgress(counts()),
    });
    await renderPage();

    const badges = screen.getAllByTestId("trail-step-number").map((el) => el.textContent);
    expect(badges).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
  });

  it("os rótulos das seções usam o token de texto com contraste (text-text-muted)", async () => {
    mockedProgress.mockResolvedValue({
      ok: true,
      data: deriveOnboardingProgress(counts()),
    });
    await renderPage();

    expect(screen.getByText("Essenciais")).toHaveClass("text-text-muted");
    expect(screen.getByText(/Opcionais — 0 de 2 concluídos/)).toHaveClass(
      "text-text-muted",
    );
  });
});
